import type { IncomingMessage, ServerResponse } from "node:http";
import type { Pool } from "pg";
import { describe, expect, it } from "vitest";
import { handleStudentRequest } from "../../../backend/src/api/students";
import type { AuthUser } from "../../../backend/src/auth/authorization";

/**
 * Локальные контрактные проверки F27/C07 с подменённым pool.
 * Они фиксируют HTTP-статусы, форму ответа и параметры ownership-запроса.
 * Реальный PostgreSQL, SQL-индексы, HTTP-сервер и миграции здесь НЕ проверяются:
 * для этого нужны отдельные интеграционные проверки T15 (R02/R03/R08/R10).
 */

interface QueryCall {
  text: string;
  params: unknown[];
}

type FakeRow = Record<string, unknown>;

function makePool(results: FakeRow[][]) {
  const queries: QueryCall[] = [];
  const pool = {
    query: async (text: string, params: unknown[] = []) => {
      queries.push({ text, params });
      return { rows: results[queries.length - 1] ?? [] };
    },
  };
  return { pool: pool as unknown as Pool, queries };
}

function makeRequest(method: string, url: string, body?: unknown) {
  const chunks = body === undefined ? [] : [Buffer.from(JSON.stringify(body))];
  return {
    method,
    url,
    headers: { host: "localhost" },
    async *[Symbol.asyncIterator]() {
      yield* chunks;
    },
  } as unknown as IncomingMessage;
}

function makeResponse() {
  const raw = {
    statusCode: 200,
    payload: "",
    headers: new Map<string, string | number | readonly string[]>(),
    setHeader(name: string, value: string | number | readonly string[]) {
      raw.headers.set(name.toLowerCase(), value);
      return raw;
    },
    getHeader(name: string) {
      return raw.headers.get(name.toLowerCase());
    },
    end(chunk?: unknown) {
      if (chunk !== undefined) raw.payload += String(chunk);
      return raw;
    },
  };
  return { response: raw as unknown as ServerResponse, raw };
}

const teacherA: AuthUser = { id: "teacher-a", role: "teacher" };
const teacherB: AuthUser = { id: "teacher-b", role: "teacher" };
const studentUser: AuthUser = { id: "student-a", role: "student" };
const admin: AuthUser = { id: "admin-1", role: "admin" };
const studentUuid = "11111111-1111-4111-8111-111111111111";

describe("F27/C07: контракт students API с подменённым pool", () => {
  it("отклоняет отсутствие сессии, ученика и создание ученика администратором до запроса к БД", async () => {
    const { pool, queries } = makePool([]);

    await expect(
      handleStudentRequest(
        makeRequest("GET", "/api/v1/students"),
        makeResponse().response,
        pool,
        null,
        "req-unauth",
      ),
    ).rejects.toMatchObject({ status: 401, code: "UNAUTHENTICATED" });

    await expect(
      handleStudentRequest(
        makeRequest("GET", "/api/v1/students"),
        makeResponse().response,
        pool,
        studentUser,
        "req-student",
      ),
    ).rejects.toMatchObject({ status: 403, code: "FORBIDDEN" });

    await expect(
      handleStudentRequest(
        makeRequest("POST", "/api/v1/students", { name: "Нельзя создать" }),
        makeResponse().response,
        pool,
        admin,
        "req-admin-create",
      ),
    ).rejects.toMatchObject({ status: 403, code: "FORBIDDEN" });

    expect(queries).toHaveLength(0);
  });

  it("строит список только в пределах преподавателя и возвращает пагинацию с request id", async () => {
    const ownRow = { id: "student-a", name: "Синтетический ученик A", is_active: true };
    const { pool, queries } = makePool([[{ count: "1" }], [ownRow]]);
    const { response, raw } = makeResponse();

    const handled = await handleStudentRequest(
      makeRequest("GET", "/api/v1/students?limit=10&offset=0"),
      response,
      pool,
      teacherA,
      "req-list-a",
    );

    expect(handled).toBe(true);
    expect(queries).toHaveLength(2);
    expect(queries[0].text).toContain("teacher_id = $1");
    expect(queries[0].params).toEqual([teacherA.id]);
    // T06: параметры поиска и активности идут первыми, затем teacher_id и только потом LIMIT/OFFSET.
    expect(queries[1].text).toContain("teacher_id = $1");
    expect(queries[1].text).toContain("LIMIT $2 OFFSET $3");
    expect(queries[1].params).toEqual([teacherA.id, 10, 0]);
    expect(raw.statusCode).toBe(200);
    expect(raw.getHeader("content-type")).toContain("application/json");
    expect(raw.getHeader("cache-control")).toBe("no-store");
    expect(raw.getHeader("x-request-id")).toBe("req-list-a");
    expect(JSON.parse(raw.payload)).toEqual({
      items: [ownRow],
      pagination: { limit: 10, offset: 0, total: 1 },
    });
  });

  it("не отдаёт чужого ученика преподавателю B и скрывает его за 404", async () => {
    const { pool, queries } = makePool([[]]);
    const { response, raw } = makeResponse();

    await expect(
      handleStudentRequest(
        makeRequest("GET", `/api/v1/students/${studentUuid}`),
        response,
        pool,
        teacherB,
        "req-foreign",
      ),
    ).rejects.toMatchObject({ status: 404, code: "NOT_FOUND" });

    expect(queries).toHaveLength(1);
    expect(queries[0].text).toContain("WHERE id = $1 AND teacher_id = $2");
    expect(queries[0].params).toEqual([studentUuid, teacherB.id]);
    expect(raw.payload).toBe("");
  });

  it("даёт администратору чтение без ownership-фильтра, но проверяет и нормализует POST преподавателя", async () => {
    const adminRow = { id: "student-a", name: "Синтетический ученик A", is_active: true };
    const adminPool = makePool([[adminRow], []]);
    const adminResponse = makeResponse();

    await expect(
      handleStudentRequest(
        makeRequest("GET", `/api/v1/students/${studentUuid}`),
        adminResponse.response,
        adminPool.pool,
        admin,
        "req-admin-get",
      ),
    ).resolves.toBe(true);
    // T06: карточка читает профиль, затем занятия из нового серверного расписания:
    // явные занятия, шаблоны серий и список переопределённых экземпляров. Плоской таблицы lessons здесь больше нет.
    expect(adminPool.queries).toHaveLength(4);
    expect(adminPool.queries[0].text).not.toContain("teacher_id");
    expect(adminPool.queries[0].params).toEqual([studentUuid]);
    expect(adminPool.queries[1].text).toContain("o.teacher_id = $1");
    expect(adminPool.queries[1].text).not.toContain("student_id = $1");
    expect(adminPool.queries[1].params.slice(0, 1)).toEqual([admin.id]);
    expect(adminPool.queries[2].text).toContain("FROM lesson_series WHERE teacher_id = $1");
    expect(adminPool.queries[2].params).toEqual([admin.id]);
    expect(adminPool.queries[3].text).toContain("schedule_occurrences WHERE teacher_id = $1 AND series_id IS NOT NULL");
    expect(adminPool.queries[3].params).toEqual([admin.id]);
    expect(adminResponse.raw.statusCode).toBe(200);
    expect(JSON.parse(adminResponse.raw.payload)).toEqual({ student: adminRow, lessons: [] });

    const invalidPool = makePool([]);
    await expect(
      handleStudentRequest(
        makeRequest("POST", "/api/v1/students", { name: "   " }),
        makeResponse().response,
        invalidPool.pool,
        teacherA,
        "req-invalid",
      ),
    ).rejects.toMatchObject({ status: 400, code: "VALIDATION_ERROR" });
    expect(invalidPool.queries).toHaveLength(0);

    const createdRow = {
      id: "student-new",
      name: "Иван Синтетический",
      contacts: "",
      notes: "",
      default_hourly_rate: 1500,
      is_active: true,
    };
    const createPool = makePool([[createdRow]]);
    const createResponse = makeResponse();
    await expect(
      handleStudentRequest(
        makeRequest("POST", "/api/v1/students", {
          name: "  Иван Синтетический  ",
          contacts: "",
          notes: "",
        }),
        createResponse.response,
        createPool.pool,
        teacherA,
        "req-create",
      ),
    ).resolves.toBe(true);
    expect(createPool.queries).toHaveLength(1);
    expect(createPool.queries[0].params).toEqual([
      teacherA.id,
      "Иван Синтетический",
      "",
      "",
      1500,
    ]);
    expect(createResponse.raw.statusCode).toBe(201);
    expect(JSON.parse(createResponse.raw.payload)).toEqual({ student: createdRow });
  });
});
