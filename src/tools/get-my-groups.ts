import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { D2LApiClient, DEFAULT_CACHE_TTLS } from "../api/index.js";
import { GetMyGroupsSchema } from "./schemas.js";
import { toolResponse, errorResponse, sanitizeError, resolveCourseRef } from "./tool-helpers.js";
import { log } from "../utils/logger.js";

interface EnrollmentResponse {
  Items: Array<{
    OrgUnit: { Id: number; Name: string; Code: string };
  }>;
}

interface GroupCategory {
  GroupCategoryId: number;
  Name: string;
  Description?: { Text?: string; Html?: string } | null;
}

interface GroupData {
  GroupId: number;
  Name: string;
  Code?: string;
  Description?: { Text?: string; Html?: string } | null;
  Enrollments?: number[];
}

export function registerGetMyGroups(server: McpServer, apiClient: D2LApiClient): void {
  server.registerTool(
    "get_my_groups",
    {
      title: "Get My Groups",
      description:
        "List the project, lab, or study groups you belong to in a Brightspace course, organized by group category. " +
        "Use when a student asks which group or lab team they are in. " +
        "Example: 'What lab group am I in for ECE 264?'",
      inputSchema: GetMyGroupsSchema,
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

        const categories = await apiClient.get<GroupCategory[]>(
          apiClient.lp(`/${courseId}/groupcategories/`),
          { ttl: DEFAULT_CACHE_TTLS.enrollments }
        );

        if (!Array.isArray(categories) || categories.length === 0) {
          return toolResponse({
            courseId,
            ...(courseName ? { courseName } : {}),
            groups: [],
            note: "This course does not have any visible group categories.",
          });
        }

        const results = await Promise.allSettled(
          categories.map(async (cat) => {
            const myGroups = await apiClient.get<GroupData[]>(
              apiClient.lp(`/${courseId}/groupcategories/${cat.GroupCategoryId}/groups/mygroups`),
              { ttl: DEFAULT_CACHE_TTLS.enrollments }
            );
            return (Array.isArray(myGroups) ? myGroups : []).map((g) => ({
              categoryId: cat.GroupCategoryId,
              categoryName: cat.Name,
              groupId: g.GroupId,
              name: g.Name,
              code: g.Code ?? null,
              description: g.Description?.Text?.trim() || null,
              memberCount: Array.isArray(g.Enrollments) ? g.Enrollments.length : null,
            }));
          })
        );

        const groups = results.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
        log("INFO", `get_my_groups: Retrieved ${groups.length} group(s) across ${categories.length} categories for course ${courseId}`);

        return toolResponse({
          courseId,
          ...(courseName ? { courseName } : {}),
          categoryCount: categories.length,
          groups,
        });
      } catch (error) {
        return sanitizeError(error);
      }
    }
  );
}
