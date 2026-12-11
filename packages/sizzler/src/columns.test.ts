import type { SQL } from "drizzle-orm";
import {
  getTableConfig,
  index as sqliteIndex,
  SQLiteDialect,
  uniqueIndex as sqliteUniqueIndex,
  type SQLiteColumnBuilder,
} from "drizzle-orm/sqlite-core";
import { describe, expect, test } from "vitest";
import {
  boolean,
  createdAt,
  enums,
  foreignKey,
  index,
  jsonArray,
  primaryKey,
  table,
  text,
  timestamp,
  uniqueIndex,
  updatedAt,
} from "./columns/index.js";

/** The column `builder` makes, as drizzle (and drizzle-kit) reads it from a table. */
function built(builder: SQLiteColumnBuilder) {
  return getTableConfig(table("t", { c: builder })).columns[0]!;
}

/** A SQL default as the statement text drizzle-kit writes. */
function sqlText(value: unknown): string {
  return new SQLiteDialect().sqlToQuery(value as SQL).sql;
}

const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

describe("Column Factories", () => {
  describe("primaryKey", () => {
    test("makes a required text primary key named 'id' by default", () => {
      expect(built(primaryKey())).toMatchObject({
        name: "id",
        columnType: "SQLiteText",
        primary: true,
        notNull: true,
      });
    });

    test("takes a custom column name", () => {
      expect(built(primaryKey("custom_id")).name).toBe("custom_id");
    });

    test("defaults to a fresh ULID on each insert", () => {
      const makeId = built(primaryKey()).defaultFn!;
      const first = makeId();
      const second = makeId();

      expect(first).toMatch(ULID);
      expect(second).toMatch(ULID);
      expect(second).not.toBe(first);
    });
  });

  describe("foreignKey", () => {
    const users = table("users", { id: primaryKey() });

    /** The one foreign key of a table whose `userId` column is `builder`. */
    function reference(builder: SQLiteColumnBuilder) {
      const config = getTableConfig(table("t", { id: primaryKey(), userId: builder }));
      const key = config.foreignKeys[0]!;
      const { columns, foreignColumns, foreignTable } = key.reference();
      return {
        column: config.columns.find((c) => c.name === "user_id")!,
        from: columns.map((c) => c.name),
        to: `${getTableConfig(foreignTable).name}.${foreignColumns.map((c) => c.name).join()}`,
        onDelete: key.onDelete,
        onUpdate: key.onUpdate,
      };
    }

    test("makes a text column referencing the target, matching ULID primary keys", () => {
      const fk = reference(foreignKey("user_id", users.id));

      expect(fk.column.columnType).toBe("SQLiteText");
      expect(fk).toMatchObject({ from: ["user_id"], to: "users.id" });
    });

    test("makes an integer column when type is 'integer'", () => {
      expect(reference(foreignKey("user_id", users.id, "integer")).column.columnType).toBe("SQLiteInteger");
    });

    test("carries cascade actions", () => {
      const fk = reference(foreignKey("user_id", users.id, "text", { onDelete: "cascade", onUpdate: "cascade" }));

      expect(fk).toMatchObject({ onDelete: "cascade", onUpdate: "cascade" });
    });

    test("carries set null on delete", () => {
      expect(reference(foreignKey("user_id", users.id, "text", { onDelete: "set null" })).onDelete).toBe("set null");
    });
  });

  describe("timestamp", () => {
    test("makes a nullable integer column read as a Date in seconds", () => {
      expect(built(timestamp("occurred_at"))).toMatchObject({
        name: "occurred_at",
        columnType: "SQLiteTimestamp",
        mode: "timestamp",
        notNull: false,
      });
    });
  });

  describe("createdAt", () => {
    test("is a required 'created_at' timestamp the database fills in", () => {
      const column = built(createdAt());

      expect(column).toMatchObject({ name: "created_at", mode: "timestamp", notNull: true });
      expect(sqlText(column.default)).toBe("(unixepoch())");
      expect(column.onUpdateFn).toBeUndefined();
    });
  });

  describe("updatedAt", () => {
    test("is a required 'updated_at' timestamp, set again on every update", () => {
      const column = built(updatedAt());

      expect(column).toMatchObject({ name: "updated_at", mode: "timestamp", notNull: true });
      expect(sqlText(column.default)).toBe("(unixepoch())");
      expect(column.onUpdateFn!()).toBeInstanceOf(Date);
    });
  });

  describe("boolean", () => {
    test("makes an integer column read as a boolean", () => {
      expect(built(boolean("is_active"))).toMatchObject({
        name: "is_active",
        columnType: "SQLiteBoolean",
        mode: "boolean",
      });
    });
  });

  describe("enums", () => {
    const statusValues = ["pending", "active", "completed"] as const;

    test("makes a text column limited to the values", () => {
      expect(built(enums("status", statusValues))).toMatchObject({
        name: "status",
        columnType: "SQLiteText",
        enumValues: ["pending", "active", "completed"],
      });
    });

    test("defaults to the first value when no default is given", () => {
      expect(built(enums("status", statusValues)).default).toBe("pending");
    });

    test("takes a custom default value", () => {
      expect(built(enums("status", statusValues, "active")).default).toBe("active");
    });

    test("works with a single value", () => {
      expect(built(enums("type", ["only"] as const))).toMatchObject({ enumValues: ["only"], default: "only" });
    });
  });

  describe("jsonArray", () => {
    test("makes a text column read as JSON", () => {
      expect(built(jsonArray<string[]>("tags"))).toMatchObject({ name: "tags", columnType: "SQLiteTextJson" });
    });
  });

  describe("Integration: Full table definition", () => {
    test("builds a table from every column type, in order", () => {
      const users = table("users", { id: primaryKey() });

      const tasks = table("tasks", {
        id: primaryKey(),
        title: text("title").notNull(),
        priority: enums("priority", ["low", "medium", "high"] as const, "medium"),
        isCompleted: boolean("is_completed"),
        assigneeId: foreignKey("assignee_id", users.id),
        tags: jsonArray<string[]>("tags"),
        dueAt: timestamp("due_at"),
        createdAt: createdAt(),
        updatedAt: updatedAt(),
      });

      const config = getTableConfig(tasks);
      expect(config.name).toBe("tasks");
      expect(config.columns.map((c) => c.name)).toEqual([
        "id",
        "title",
        "priority",
        "is_completed",
        "assignee_id",
        "tags",
        "due_at",
        "created_at",
        "updated_at",
      ]);
      expect(config.foreignKeys).toHaveLength(1);
    });
  });

  // Schemas import these from sizzler instead of drizzle-orm/sqlite-core, so
  // they must stay drizzle's own builders (drizzle-kit reads what they return).
  describe("index builders", () => {
    test("re-export drizzle's index and uniqueIndex", () => {
      expect(index).toBe(sqliteIndex);
      expect(uniqueIndex).toBe(sqliteUniqueIndex);
    });
  });
});
