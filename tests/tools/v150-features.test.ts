import { describe, expect, it, vi } from "vitest";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerSearchCourse } from "../../src/tools/search-course.js";
import { registerGetMyGroups } from "../../src/tools/get-my-groups.js";
import { resolveSchoolFlag, SCHOOL_PRESETS } from "../../src/cli/school.js";
import type { D2LApiClient } from "../../src/api/index.js";

function captureTool(register: (server: McpServer, api: D2LApiClient) => void, api: D2LApiClient) {
  let handler: ((args: any) => Promise<any>) | null = null;
  const fakeServer = {
    registerTool: (_name: string, _meta: any, fn: any) => {
      handler = fn;
    },
  } as unknown as McpServer;
  register(fakeServer, api);
  return (args: any) => handler!(args);
}

function makeFakeApi(get: any): D2LApiClient {
  return {
    get,
    le: (orgUnitId: number, path: string) => `/d2l/api/le/1.0/${orgUnitId}${path}`,
    lp: (path: string) => `/d2l/api/lp/1.0${path}`,
  } as unknown as D2LApiClient;
}

describe("search_course", () => {
  it("finds matches across content modules, announcements, and assignments", async () => {
    const get = vi.fn(async (endpoint: string) => {
      if (endpoint.endsWith("/content/toc")) {
        return {
          Modules: [
            {
              ModuleId: 10,
              Title: "Week 5",
              Topics: [{ TopicId: 11, Title: "Midterm Review Slides.pdf", Description: { Text: "Covers chapters 1-4" } }],
            },
          ],
        };
      }
      if (endpoint.endsWith("/news/")) {
        return [{ Id: 20, Title: "Midterm room change", Body: { Text: "Moved to Hall B" }, StartDate: "2026-10-10T12:00:00Z" }];
      }
      if (endpoint.endsWith("/dropbox/folders/")) {
        return [{ Id: 30, Name: "Midterm Practice Sheet", CustomInstructions: { Text: "Optional" }, DueDate: "2026-10-12T23:59:00Z" }];
      }
      return [];
    });
    const call = captureTool(registerSearchCourse, makeFakeApi(get));
    const res = await call({ courseId: 101, query: "midterm", limit: 10 });
    const parsed = JSON.parse(res.content[0].text);
    expect(parsed.totalMatches).toBe(3);
    expect(parsed.matches.map((m: any) => m.kind).sort()).toEqual(["announcement", "assignment", "content_topic"]);
  });
});

describe("get_my_groups", () => {
  it("returns enrolled groups across categories", async () => {
    const get = vi.fn(async (endpoint: string) => {
      if (endpoint.endsWith("/groupcategories/")) {
        return [{ GroupCategoryId: 5, Name: "Lab Teams" }];
      }
      if (endpoint.endsWith("/groupcategories/5/groups/mygroups")) {
        return [{ GroupId: 50, Name: "Lab Team B", Code: "LAB-B", Enrollments: [1, 2, 3] }];
      }
      return [];
    });
    const call = captureTool(registerGetMyGroups, makeFakeApi(get));
    const res = await call({ courseId: 101 });
    const parsed = JSON.parse(res.content[0].text);
    expect(parsed.groups).toHaveLength(1);
    expect(parsed.groups[0]).toMatchObject({ categoryName: "Lab Teams", name: "Lab Team B", memberCount: 3 });
  });
});

describe("school preset flags", () => {
  it("resolves built-in university flags", () => {
    expect(resolveSchoolFlag(["--purdue"])).toBe(SCHOOL_PRESETS.purdue);
    expect(resolveSchoolFlag(["--waterloo"])).toBe(SCHOOL_PRESETS.waterloo);
    expect(resolveSchoolFlag(["--mcgill"])).toBe(SCHOOL_PRESETS.mcgill);
    expect(resolveSchoolFlag(["--yes"])).toBeUndefined();
  });
});
