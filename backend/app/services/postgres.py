"""Postgres access through the Supabase pooler.

Table calls keep the same chained shape the routes already use
(`table().select().eq().execute()`), so Auth stays on the Supabase client
and every row read or write goes through DATABASE_URL.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import date, datetime
from decimal import Decimal
from typing import Any
from uuid import UUID

from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from psycopg_pool import ConnectionPool

from app.config import DATABASE_URL

TABLES = {
    "documents",
    "policies",
    "profiles",
    "organizations",
    "join_requests",
    "audit_events",
}
IDENT = re.compile(r"^[a-z_][a-z0-9_]*$")
JSON_PATH = re.compile(r"^([a-z_][a-z0-9_]*)->>([a-z_][a-z0-9_]*)$")
JSON_COLUMNS = {
    "extracted_data",
    "audit_result",
    "agent_trace",
    "metadata",
}

_pool: ConnectionPool | None = None


class QueryError(Exception):
    def __init__(self, message: str, code: str | None = None):
        super().__init__(message)
        self.code = code


@dataclass
class QueryResult:
    data: list[dict] | None = None


def enabled() -> bool:
    return bool(DATABASE_URL and "[YOUR-DATABASE-PASSWORD]" not in DATABASE_URL)


def _dsn() -> str:
    url = (DATABASE_URL or "").strip()
    if not url:
        raise QueryError("DATABASE_URL is not set")
    if "sslmode=" not in url:
        url += ("&" if "?" in url else "?") + "sslmode=require"
    return url


def pool() -> ConnectionPool:
    global _pool
    if _pool is None:
        _pool = ConnectionPool(
            conninfo=_dsn(),
            min_size=1,
            max_size=5,
            kwargs={"row_factory": dict_row, "autocommit": True},
        )
    return _pool


def _ident(name: str) -> str:
    if not IDENT.match(name):
        raise QueryError(f"Invalid identifier: {name}")
    return name


def _column_sql(name: str) -> str:
    path = JSON_PATH.match(name)
    if path:
        return f"{path.group(1)}->>'{path.group(2)}'"
    return _ident(name)


def _select_sql(columns: str) -> str:
    raw = (columns or "*").strip()
    if raw == "*":
        return "*"
    parts = [part.strip() for part in raw.split(",") if part.strip()]
    return ", ".join(_column_sql(part) for part in parts)


def _jsonable(value: Any) -> Any:
    if isinstance(value, UUID):
        return str(value)
    if isinstance(value, datetime):
        return value.isoformat()
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, Decimal):
        return float(value)
    if isinstance(value, list):
        return [_jsonable(item) for item in value]
    if isinstance(value, dict):
        return {key: _jsonable(item) for key, item in value.items()}
    if isinstance(value, memoryview):
        return value.tobytes()
    return value


def _row(record: dict | None) -> dict | None:
    if record is None:
        return None
    return {key: _jsonable(value) for key, value in record.items()}


def _adapt(column: str, value: Any) -> Any:
    if column == "embedding" and isinstance(value, list):
        return "[" + ",".join(str(float(item)) for item in value) + "]"
    if column in JSON_COLUMNS or isinstance(value, dict) or (
        isinstance(value, list) and value and isinstance(value[0], (dict, list))
    ):
        return Jsonb(value)
    return value


def _placeholder(column: str) -> str:
    if column == "embedding":
        return "%s::vector"
    return "%s"


class NotFilter:
    def __init__(self, query: "TableQuery"):
        self._query = query

    def is_(self, column: str, value: str) -> "TableQuery":
        if str(value).lower() != "null":
            raise QueryError("Only IS NULL filters are supported")
        self._query._filters.append((_column_sql(column) + " IS NOT NULL", []))
        return self._query


class TableQuery:
    def __init__(self, table: str):
        if table not in TABLES:
            raise QueryError(f"Unknown table: {table}")
        self._table = table
        self._action = "select"
        self._columns = "*"
        self._payload: dict | list[dict] | None = None
        self._filters: list[tuple[str, list]] = []
        self._order: tuple[str, bool] | None = None
        self._limit: int | None = None
        self.not_ = NotFilter(self)

    def select(self, columns: str = "*") -> "TableQuery":
        self._action = "select"
        self._columns = columns
        return self

    def insert(self, payload: dict | list[dict]) -> "TableQuery":
        self._action = "insert"
        self._payload = payload
        return self

    def update(self, payload: dict) -> "TableQuery":
        self._action = "update"
        self._payload = payload
        return self

    def upsert(self, payload: dict) -> "TableQuery":
        self._action = "upsert"
        self._payload = payload
        return self

    def eq(self, column: str, value: Any) -> "TableQuery":
        self._filters.append((f"{_column_sql(column)} = %s", [value]))
        return self

    def neq(self, column: str, value: Any) -> "TableQuery":
        self._filters.append((f"{_column_sql(column)} <> %s", [value]))
        return self

    def in_(self, column: str, values: list) -> "TableQuery":
        if not values:
            self._filters.append(("FALSE", []))
            return self
        marks = ", ".join(["%s"] * len(values))
        self._filters.append((f"{_column_sql(column)} IN ({marks})", list(values)))
        return self

    def ilike(self, column: str, value: str) -> "TableQuery":
        self._filters.append((f"{_column_sql(column)} ILIKE %s", [value]))
        return self

    def order(self, column: str, desc: bool = False) -> "TableQuery":
        self._order = (_column_sql(column), desc)
        return self

    def limit(self, count: int) -> "TableQuery":
        self._limit = int(count)
        return self

    def execute(self) -> QueryResult:
        sql, params = self._sql()
        try:
            with pool().connection() as conn:
                with conn.cursor() as cur:
                    cur.execute(sql, params)
                    if cur.description is None:
                        return QueryResult(data=[])
                    rows = [_row(record) for record in cur.fetchall()]
                    return QueryResult(data=rows)
        except QueryError:
            raise
        except Exception as exc:
            raise QueryError(str(exc), getattr(exc, "sqlstate", None)) from exc

    def _where(self) -> tuple[str, list]:
        if not self._filters:
            return "", []
        clauses = []
        params: list = []
        for clause, values in self._filters:
            clauses.append(clause)
            params.extend(values)
        return " WHERE " + " AND ".join(clauses), params

    def _sql(self) -> tuple[str, list]:
        if self._action == "select":
            sql = f"SELECT {_select_sql(self._columns)} FROM {self._table}"
            where, params = self._where()
            sql += where
            if self._order:
                direction = "DESC" if self._order[1] else "ASC"
                sql += f" ORDER BY {self._order[0]} {direction}"
            if self._limit is not None:
                sql += " LIMIT %s"
                params.append(self._limit)
            return sql, params
        if self._action == "insert":
            return self._insert_sql(self._payload, upsert=False)
        if self._action == "upsert":
            return self._insert_sql(self._payload, upsert=True)
        if self._action == "update":
            return self._update_sql(self._payload or {})
        raise QueryError(f"Unsupported action: {self._action}")

    def _insert_sql(self, payload: dict | list[dict] | None, upsert: bool) -> tuple[str, list]:
        rows = payload if isinstance(payload, list) else [payload or {}]
        if not rows or not rows[0]:
            raise QueryError("Insert payload is empty")
        columns = [_ident(key) for key in rows[0].keys()]
        values_sql = []
        params: list = []
        for row in rows:
            values_sql.append("(" + ", ".join(_placeholder(column) for column in columns) + ")")
            for column in columns:
                params.append(_adapt(column, row.get(column)))
        sql = f"INSERT INTO {self._table} ({', '.join(columns)}) VALUES {', '.join(values_sql)}"
        if upsert:
            updates = ", ".join(f"{column} = EXCLUDED.{column}" for column in columns if column != "id")
            sql += f" ON CONFLICT (id) DO UPDATE SET {updates}" if updates else " ON CONFLICT (id) DO NOTHING"
        sql += " RETURNING *"
        return sql, params

    def _update_sql(self, payload: dict) -> tuple[str, list]:
        if not payload:
            raise QueryError("Update payload is empty")
        assignments = []
        params: list = []
        for key, value in payload.items():
            column = _ident(key)
            assignments.append(f"{column} = {_placeholder(column)}")
            params.append(_adapt(column, value))
        where, where_params = self._where()
        if not where:
            raise QueryError("Update requires a filter")
        sql = f"UPDATE {self._table} SET {', '.join(assignments)}{where} RETURNING *"
        return sql, params + where_params


class PostgresClient:
    def table(self, name: str) -> TableQuery:
        return TableQuery(name)

    def rpc(self, name: str, params: dict) -> "RpcQuery":
        return RpcQuery(name, params)


class RpcQuery:
    def __init__(self, name: str, params: dict):
        if name != "match_invoice_embeddings":
            raise QueryError(f"Unknown function: {name}")
        self._params = params

    def execute(self) -> QueryResult:
        embedding = self._params.get("query_embedding") or []
        vector = "[" + ",".join(str(float(item)) for item in embedding) + "]"
        sql = (
            "SELECT * FROM match_invoice_embeddings("
            "%s::vector, %s::uuid, %s::uuid, %s, %s)"
        )
        values = [
            vector,
            self._params.get("match_org"),
            self._params.get("exclude_id"),
            self._params.get("match_threshold"),
            self._params.get("match_count"),
        ]
        try:
            with pool().connection() as conn:
                with conn.cursor() as cur:
                    cur.execute(sql, values)
                    rows = [_row(record) for record in cur.fetchall()]
                    return QueryResult(data=rows)
        except Exception as exc:
            raise QueryError(str(exc), getattr(exc, "sqlstate", None)) from exc


client = PostgresClient()
