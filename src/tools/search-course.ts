import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { D2LApiClient, DEFAULT_CACHE_TTLS } from "../api/index.js";
import { SearchCourseSchema } from "./schemas.js";
import { toolResponse, errorResponse, sanitizeError, resolveCourseRef } from "./tool-helpers.js";
import { log } from "../utils/logger.js";

interface EnrollmentResponse {
  Items: Array<{
    OrgUnit: { Id: number; Name: string; Code: string };
  }>;
}

interface ContentModule {
  ModuleId: number;
  Title: string;
  Description?: { Text?: string; Html?: string } | null;
  Modules?: ContentModule[];
  Topics?: Array<{
    TopicId: number;
    Title: string;
    Description?: { Text?: string; Html?: string } | null;
    Url?: string | null;
    TypeIdentifier?: string;
  }>;
}

interface NewsItem {
  Id: number;
  Title: string;
  Body?: { Text?: string } | null;
  StartDate?: string | null;
  CreatedDate?: string | null;
}

interface DropboxFolder {
  Id: number;
  Name: string;
  CustomInstructions?: { Text?: string } | null;
  DueDate?: string | null;
}

export interface CourseSearchHit {
  kind: "content_module" | "content_topic" | "announcement" | "assignment";
  id: number;
  title: string;
  location: string;
  snippet: string;
  date?: string | null;
}

function makeSnippet(text: string, queryLower: string): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return "";
  const idx = clean.toLowerCase().indexOf(queryLower);
  if (idx < 0) return clean.slice(0, 180);
  const start = Math.max(0, idx - 60);
  const end = Math.min(clean.length, idx + queryLower.length + 100);
  return `${start > 0 ? "..." : ""}${clean.slice(start, end)}${end < clean.length ? "..." : ""}`;
}

function searchModules(
  modules: ContentModule[],
  queryLower: string,
  trail: string[],
  hits: CourseSearchHit[],
  depth = 0
): void {
  if (depth > 10) return;
  for (const mod of modules) {
    const nextTrail = [...trail, mod.Title];
    const modDesc = mod.Description?.Text ?? "";
    if (mod.Title.toLowerCase().includes(queryLower) || modDesc.toLowerCase().includes(queryLower)) {
      hits.push({
        kind: "content_module",
        id: mod.ModuleId,
        title: mod.Title,
        location: nextTrail.join(" > "),
        snippet: makeSnippet(modDesc || mod.Title, queryLower),
      });
    }
    for (const topic of mod.Topics ?? []) {
      const topicDesc = topic.Description?.Text ?? "";
      const hay = `${topic.Title} ${topicDesc} ${topic.Url ?? ""}`.toLowerCase();
      if (hay.includes(queryLower)) {
        hits.push({
          kind: "content_topic",
          id: topic.TopicId,
          title: topic.Title,
          location: nextTrail.join(" > "),
          snippet: makeSnippet(topicDesc || topic.Title, queryLower),
        });
      }
    }
    if (mod.Modules?.length) {
      searchModules(mod.Modules, queryLower, nextTrail, hits, depth + 1);
    }
  }
}

export function registerSearchCourse(server: McpServer, apiClient: D2LApiClient): void {
  server.registerTool(
    "search_course",
    {
      title: "Search Course",
      description:
        "Search inside a Brightspace course across content modules, files/topics, announcements, and assignments for a keyword or phrase. " +
        "Use when a student asks to find specific slides, policies, lab instructions, or mentions inside a class. " +
        "Example: 'Find the midterm review slides in CS 101' or 'Where does the syllabus mention late work?'",
      inputSchema: SearchCourseSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async (args) => {
      try {
        let courseId = args.courseId;
        let courseName: string | undefined;

        if (!courseId && args.course) {
          const enrollmentPath = apiClient.lp("/enrollments/myenrollments/?orgUnitTypeId=3&isActive=true");
          const lookup = await apiClient.get<EnrollmentResponse>(enrollmentPath, {
            ttl: DEFAULT_CACHE_TTLS.enrollments,
          });
          const match = resolveCourseRef(
            args.course,
            lookup.Items.map((item) => ({
              id: item.OrgUnit.Id,
              name: item.OrgUnit.Name,
              code: item.OrgUnit.Code,
            }))
          );
          courseId = match.id;
          courseName = match.name;
        }

        if (!courseId) {
          return errorResponse("Provide either courseId or course (course name or code). Call get_my_courses to see your courses.");
        }

        const queryLower = args.query.trim().toLowerCase();
        const limit = args.limit ?? 25;
        const hits: CourseSearchHit[] = [];

        const [tocRes, newsRes, dropboxRes] = await Promise.allSettled([
          apiClient.get<{ Modules?: ContentModule[] }>(
            apiClient.le(courseId, "/content/toc"),
            { ttl: DEFAULT_CACHE_TTLS.enrollments }
          ),
          apiClient.get<NewsItem[]>(
            apiClient.le(courseId, "/news/"),
            { ttl: DEFAULT_CACHE_TTLS.announcements }
          ),
          apiClient.get<DropboxFolder[]>(
            apiClient.le(courseId, "/dropbox/folders/"),
            { ttl: DEFAULT_CACHE_TTLS.assignments }
          ),
        ]);

        if (tocRes.status === "fulfilled" && Array.isArray(tocRes.value?.Modules)) {
          searchModules(tocRes.value.Modules, queryLower, [], hits);
        }

        if (newsRes.status === "fulfilled" && Array.isArray(newsRes.value)) {
          for (const item of newsRes.value) {
            const body = item.Body?.Text ?? "";
            if (item.Title.toLowerCase().includes(queryLower) || body.toLowerCase().includes(queryLower)) {
              hits.push({
                kind: "announcement",
                id: item.Id,
                title: item.Title,
                location: "Announcements",
                snippet: makeSnippet(body || item.Title, queryLower),
                date: item.StartDate ?? item.CreatedDate ?? null,
              });
            }
          }
        }

        if (dropboxRes.status === "fulfilled" && Array.isArray(dropboxRes.value)) {
          for (const folder of dropboxRes.value) {
            const instr = folder.CustomInstructions?.Text ?? "";
            if (folder.Name.toLowerCase().includes(queryLower) || instr.toLowerCase().includes(queryLower)) {
              hits.push({
                kind: "assignment",
                id: folder.Id,
                title: folder.Name,
                location: "Assignments",
                snippet: makeSnippet(instr || folder.Name, queryLower),
                date: folder.DueDate ?? null,
              });
            }
          }
        }

        const returned = hits.slice(0, limit);
        log("INFO", `search_course: ${hits.length} match(es) for "${args.query}" in course ${courseId}`);

        return toolResponse({
          courseId,
          ...(courseName ? { courseName } : {}),
          query: args.query,
          totalMatches: hits.length,
          truncated: hits.length > returned.length,
          matches: returned,
        });
      } catch (error) {
        return sanitizeError(error);
      }
    }
  );
}
