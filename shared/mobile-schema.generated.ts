// Generated schema metadata; contains NO production rows.
export const MOBILE_SCHEMA = {
  "schema": "circles_app",
  "projectRef": "vvclcsqletcxzoaayqzq",
  "capturedAt": "2026-10-24",
  "metadataOnly": true,
  "tables": [
    {
      "table_schema": "circles_app",
      "table_name": "_dataMigrations",
      "table_type": "BASE TABLE",
      "rls_enabled": true,
      "rls_forced": false,
      "columns": [
        {
          "name": "key",
          "type": "text",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "text",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "sourceTree",
          "type": "text",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "text",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "completedAt",
          "type": "timestamp with time zone",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "timestamptz",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "summary",
          "type": "jsonb",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "jsonb",
          "udt_schema": "pg_catalog",
          "maxLength": null
        }
      ],
      "constraints": [
        {
          "schema_name": "circles_app",
          "table_name": "_dataMigrations",
          "constraint_name": "_dataMigrations_pkey",
          "constraint_type": "p",
          "validated": true,
          "definition": "PRIMARY KEY (key)"
        }
      ],
      "policies": [
        {
          "schemaname": "circles_app",
          "tablename": "_dataMigrations",
          "policyname": "runtime_data_migrations_read_policy",
          "permissive": "PERMISSIVE",
          "roles": "{circles_app_runtime}",
          "cmd": "SELECT",
          "qual": "true",
          "with_check": null
        }
      ],
      "indexes": [
        {
          "table_name": "_dataMigrations",
          "index_name": "_dataMigrations_pkey",
          "is_unique": true,
          "constraint_backed": true,
          "definition": "CREATE UNIQUE INDEX \"_dataMigrations_pkey\" ON circles_app.\"_dataMigrations\" USING btree (key)"
        }
      ]
    },
    {
      "table_schema": "circles_app",
      "table_name": "activeHostLeases",
      "table_type": "BASE TABLE",
      "rls_enabled": true,
      "rls_forced": false,
      "columns": [
        {
          "name": "hostId",
          "type": "integer",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "streamId",
          "type": "integer",
          "default": null,
          "identity": null,
          "nullable": "YES",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "lastHeartbeatAt",
          "type": "timestamp with time zone",
          "default": null,
          "identity": null,
          "nullable": "YES",
          "udt_name": "timestamptz",
          "udt_schema": "pg_catalog",
          "maxLength": null
        }
      ],
      "constraints": [
        {
          "schema_name": "circles_app",
          "table_name": "activeHostLeases",
          "constraint_name": "activeHostLeases_pkey",
          "constraint_type": "p",
          "validated": true,
          "definition": "PRIMARY KEY (\"hostId\")"
        }
      ],
      "policies": [
        {
          "schemaname": "circles_app",
          "tablename": "activeHostLeases",
          "policyname": "runtime_active_host_leases_policy",
          "permissive": "PERMISSIVE",
          "roles": "{circles_app_runtime}",
          "cmd": "ALL",
          "qual": "true",
          "with_check": "true"
        }
      ],
      "indexes": [
        {
          "table_name": "activeHostLeases",
          "index_name": "activeHostLeases_pkey",
          "is_unique": true,
          "constraint_backed": true,
          "definition": "CREATE UNIQUE INDEX \"activeHostLeases_pkey\" ON circles_app.\"activeHostLeases\" USING btree (\"hostId\")"
        }
      ]
    },
    {
      "table_schema": "circles_app",
      "table_name": "activityCirclePreferences",
      "table_type": "BASE TABLE",
      "rls_enabled": true,
      "rls_forced": true,
      "columns": [
        {
          "name": "recipientId",
          "type": "integer",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "circleId",
          "type": "integer",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "muted",
          "type": "boolean",
          "default": "false",
          "identity": null,
          "nullable": "NO",
          "udt_name": "bool",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "updatedAt",
          "type": "timestamp with time zone",
          "default": "now()",
          "identity": null,
          "nullable": "NO",
          "udt_name": "timestamptz",
          "udt_schema": "pg_catalog",
          "maxLength": null
        }
      ],
      "constraints": [
        {
          "schema_name": "circles_app",
          "table_name": "activityCirclePreferences",
          "constraint_name": "activityCirclePreferences_circleId_fkey",
          "constraint_type": "f",
          "validated": true,
          "definition": "FOREIGN KEY (\"circleId\") REFERENCES circles_app.circles(id) ON DELETE CASCADE"
        },
        {
          "schema_name": "circles_app",
          "table_name": "activityCirclePreferences",
          "constraint_name": "activityCirclePreferences_recipientId_fkey",
          "constraint_type": "f",
          "validated": true,
          "definition": "FOREIGN KEY (\"recipientId\") REFERENCES circles_app.users(id) ON DELETE CASCADE"
        },
        {
          "schema_name": "circles_app",
          "table_name": "activityCirclePreferences",
          "constraint_name": "activity_circle_preferences_recipient_circle_pkey",
          "constraint_type": "p",
          "validated": true,
          "definition": "PRIMARY KEY (\"recipientId\", \"circleId\")"
        }
      ],
      "policies": [
        {
          "schemaname": "circles_app",
          "tablename": "activityCirclePreferences",
          "policyname": "runtime_activity_circle_preferences_policy",
          "permissive": "PERMISSIVE",
          "roles": "{circles_app_runtime}",
          "cmd": "ALL",
          "qual": "true",
          "with_check": "true"
        }
      ],
      "indexes": [
        {
          "table_name": "activityCirclePreferences",
          "index_name": "activity_circle_preferences_circle_idx",
          "is_unique": false,
          "constraint_backed": false,
          "definition": "CREATE INDEX activity_circle_preferences_circle_idx ON circles_app.\"activityCirclePreferences\" USING btree (\"circleId\")"
        },
        {
          "table_name": "activityCirclePreferences",
          "index_name": "activity_circle_preferences_recipient_circle_pkey",
          "is_unique": true,
          "constraint_backed": true,
          "definition": "CREATE UNIQUE INDEX activity_circle_preferences_recipient_circle_pkey ON circles_app.\"activityCirclePreferences\" USING btree (\"recipientId\", \"circleId\")"
        }
      ]
    },
    {
      "table_schema": "circles_app",
      "table_name": "activityItems",
      "table_type": "BASE TABLE",
      "rls_enabled": true,
      "rls_forced": true,
      "columns": [
        {
          "name": "id",
          "type": "integer",
          "default": null,
          "identity": "BY DEFAULT",
          "nullable": "NO",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "recipientId",
          "type": "integer",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "actorId",
          "type": "integer",
          "default": null,
          "identity": null,
          "nullable": "YES",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "kind",
          "type": "character varying",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "varchar",
          "udt_schema": "pg_catalog",
          "maxLength": 32
        },
        {
          "name": "sourceId",
          "type": "integer",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "circleId",
          "type": "integer",
          "default": null,
          "identity": null,
          "nullable": "YES",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "postId",
          "type": "integer",
          "default": null,
          "identity": null,
          "nullable": "YES",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "createdAt",
          "type": "timestamp with time zone",
          "default": "now()",
          "identity": null,
          "nullable": "NO",
          "udt_name": "timestamptz",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "readAt",
          "type": "timestamp with time zone",
          "default": null,
          "identity": null,
          "nullable": "YES",
          "udt_name": "timestamptz",
          "udt_schema": "pg_catalog",
          "maxLength": null
        }
      ],
      "constraints": [
        {
          "schema_name": "circles_app",
          "table_name": "activityItems",
          "constraint_name": "activityItems_actorId_fkey",
          "constraint_type": "f",
          "validated": true,
          "definition": "FOREIGN KEY (\"actorId\") REFERENCES circles_app.users(id) ON DELETE SET NULL"
        },
        {
          "schema_name": "circles_app",
          "table_name": "activityItems",
          "constraint_name": "activityItems_circleId_fkey",
          "constraint_type": "f",
          "validated": true,
          "definition": "FOREIGN KEY (\"circleId\") REFERENCES circles_app.circles(id) ON DELETE SET NULL"
        },
        {
          "schema_name": "circles_app",
          "table_name": "activityItems",
          "constraint_name": "activityItems_pkey",
          "constraint_type": "p",
          "validated": true,
          "definition": "PRIMARY KEY (id)"
        },
        {
          "schema_name": "circles_app",
          "table_name": "activityItems",
          "constraint_name": "activityItems_postId_fkey",
          "constraint_type": "f",
          "validated": true,
          "definition": "FOREIGN KEY (\"postId\") REFERENCES circles_app.posts(id) ON DELETE SET NULL"
        },
        {
          "schema_name": "circles_app",
          "table_name": "activityItems",
          "constraint_name": "activityItems_recipientId_fkey",
          "constraint_type": "f",
          "validated": true,
          "definition": "FOREIGN KEY (\"recipientId\") REFERENCES circles_app.users(id) ON DELETE CASCADE"
        },
        {
          "schema_name": "circles_app",
          "table_name": "activityItems",
          "constraint_name": "activity_items_kind_check",
          "constraint_type": "c",
          "validated": true,
          "definition": "CHECK (kind::text = ANY (ARRAY['comment_on_your_post'::character varying, 'membership_approved'::character varying]::text[]))"
        },
        {
          "schema_name": "circles_app",
          "table_name": "activityItems",
          "constraint_name": "activity_items_recipient_kind_source_unique",
          "constraint_type": "u",
          "validated": true,
          "definition": "UNIQUE (\"recipientId\", kind, \"sourceId\")"
        },
        {
          "schema_name": "circles_app",
          "table_name": "activityItems",
          "constraint_name": "activity_items_source_id_positive_check",
          "constraint_type": "c",
          "validated": true,
          "definition": "CHECK (\"sourceId\" > 0)"
        },
        {
          "schema_name": "circles_app",
          "table_name": "activityItems",
          "constraint_name": "activity_items_target_shape_check",
          "constraint_type": "c",
          "validated": true,
          "definition": "CHECK (kind::text <> 'membership_approved'::text OR \"postId\" IS NULL)"
        }
      ],
      "policies": [
        {
          "schemaname": "circles_app",
          "tablename": "activityItems",
          "policyname": "runtime_activity_items_policy",
          "permissive": "PERMISSIVE",
          "roles": "{circles_app_runtime}",
          "cmd": "ALL",
          "qual": "true",
          "with_check": "true"
        }
      ],
      "indexes": [
        {
          "table_name": "activityItems",
          "index_name": "activityItems_pkey",
          "is_unique": true,
          "constraint_backed": true,
          "definition": "CREATE UNIQUE INDEX \"activityItems_pkey\" ON circles_app.\"activityItems\" USING btree (id)"
        },
        {
          "table_name": "activityItems",
          "index_name": "activity_items_actor_idx",
          "is_unique": false,
          "constraint_backed": false,
          "definition": "CREATE INDEX activity_items_actor_idx ON circles_app.\"activityItems\" USING btree (\"actorId\")"
        },
        {
          "table_name": "activityItems",
          "index_name": "activity_items_circle_idx",
          "is_unique": false,
          "constraint_backed": false,
          "definition": "CREATE INDEX activity_items_circle_idx ON circles_app.\"activityItems\" USING btree (\"circleId\")"
        },
        {
          "table_name": "activityItems",
          "index_name": "activity_items_post_idx",
          "is_unique": false,
          "constraint_backed": false,
          "definition": "CREATE INDEX activity_items_post_idx ON circles_app.\"activityItems\" USING btree (\"postId\")"
        },
        {
          "table_name": "activityItems",
          "index_name": "activity_items_recipient_id_desc_idx",
          "is_unique": false,
          "constraint_backed": false,
          "definition": "CREATE INDEX activity_items_recipient_id_desc_idx ON circles_app.\"activityItems\" USING btree (\"recipientId\", id DESC)"
        },
        {
          "table_name": "activityItems",
          "index_name": "activity_items_recipient_kind_source_unique",
          "is_unique": true,
          "constraint_backed": true,
          "definition": "CREATE UNIQUE INDEX activity_items_recipient_kind_source_unique ON circles_app.\"activityItems\" USING btree (\"recipientId\", kind, \"sourceId\")"
        },
        {
          "table_name": "activityItems",
          "index_name": "activity_items_recipient_unread_idx",
          "is_unique": false,
          "constraint_backed": false,
          "definition": "CREATE INDEX activity_items_recipient_unread_idx ON circles_app.\"activityItems\" USING btree (\"recipientId\", id DESC) WHERE (\"readAt\" IS NULL)"
        }
      ]
    },
    {
      "table_schema": "circles_app",
      "table_name": "activityPreferences",
      "table_type": "BASE TABLE",
      "rls_enabled": true,
      "rls_forced": true,
      "columns": [
        {
          "name": "recipientId",
          "type": "integer",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "commentsEnabled",
          "type": "boolean",
          "default": "true",
          "identity": null,
          "nullable": "NO",
          "udt_name": "bool",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "membershipApprovalsEnabled",
          "type": "boolean",
          "default": "true",
          "identity": null,
          "nullable": "NO",
          "udt_name": "bool",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "updatedAt",
          "type": "timestamp with time zone",
          "default": "now()",
          "identity": null,
          "nullable": "NO",
          "udt_name": "timestamptz",
          "udt_schema": "pg_catalog",
          "maxLength": null
        }
      ],
      "constraints": [
        {
          "schema_name": "circles_app",
          "table_name": "activityPreferences",
          "constraint_name": "activityPreferences_pkey",
          "constraint_type": "p",
          "validated": true,
          "definition": "PRIMARY KEY (\"recipientId\")"
        },
        {
          "schema_name": "circles_app",
          "table_name": "activityPreferences",
          "constraint_name": "activityPreferences_recipientId_fkey",
          "constraint_type": "f",
          "validated": true,
          "definition": "FOREIGN KEY (\"recipientId\") REFERENCES circles_app.users(id) ON DELETE CASCADE"
        }
      ],
      "policies": [
        {
          "schemaname": "circles_app",
          "tablename": "activityPreferences",
          "policyname": "runtime_activity_preferences_policy",
          "permissive": "PERMISSIVE",
          "roles": "{circles_app_runtime}",
          "cmd": "ALL",
          "qual": "true",
          "with_check": "true"
        }
      ],
      "indexes": [
        {
          "table_name": "activityPreferences",
          "index_name": "activityPreferences_pkey",
          "is_unique": true,
          "constraint_backed": true,
          "definition": "CREATE UNIQUE INDEX \"activityPreferences_pkey\" ON circles_app.\"activityPreferences\" USING btree (\"recipientId\")"
        }
      ]
    },
    {
      "table_schema": "circles_app",
      "table_name": "applicationSessions",
      "table_type": "BASE TABLE",
      "rls_enabled": true,
      "rls_forced": false,
      "columns": [
        {
          "name": "sessionFingerprint",
          "type": "character varying",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "varchar",
          "udt_schema": "pg_catalog",
          "maxLength": 64
        },
        {
          "name": "userOpenId",
          "type": "character varying",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "varchar",
          "udt_schema": "pg_catalog",
          "maxLength": 64
        },
        {
          "name": "appId",
          "type": "character varying",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "varchar",
          "udt_schema": "pg_catalog",
          "maxLength": 128
        },
        {
          "name": "expiresAt",
          "type": "timestamp with time zone",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "timestamptz",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "revokedAt",
          "type": "timestamp with time zone",
          "default": null,
          "identity": null,
          "nullable": "YES",
          "udt_name": "timestamptz",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "createdAt",
          "type": "timestamp with time zone",
          "default": "now()",
          "identity": null,
          "nullable": "NO",
          "udt_name": "timestamptz",
          "udt_schema": "pg_catalog",
          "maxLength": null
        }
      ],
      "constraints": [
        {
          "schema_name": "circles_app",
          "table_name": "applicationSessions",
          "constraint_name": "applicationSessions_pkey",
          "constraint_type": "p",
          "validated": true,
          "definition": "PRIMARY KEY (\"sessionFingerprint\")"
        }
      ],
      "policies": [
        {
          "schemaname": "circles_app",
          "tablename": "applicationSessions",
          "policyname": "runtime_application_sessions_policy",
          "permissive": "PERMISSIVE",
          "roles": "{circles_app_runtime}",
          "cmd": "ALL",
          "qual": "true",
          "with_check": "true"
        }
      ],
      "indexes": [
        {
          "table_name": "applicationSessions",
          "index_name": "applicationSessions_pkey",
          "is_unique": true,
          "constraint_backed": true,
          "definition": "CREATE UNIQUE INDEX \"applicationSessions_pkey\" ON circles_app.\"applicationSessions\" USING btree (\"sessionFingerprint\")"
        },
        {
          "table_name": "applicationSessions",
          "index_name": "application_sessions_expiry_idx",
          "is_unique": false,
          "constraint_backed": false,
          "definition": "CREATE INDEX application_sessions_expiry_idx ON circles_app.\"applicationSessions\" USING btree (\"expiresAt\")"
        },
        {
          "table_name": "applicationSessions",
          "index_name": "application_sessions_user_app_idx",
          "is_unique": false,
          "constraint_backed": false,
          "definition": "CREATE INDEX application_sessions_user_app_idx ON circles_app.\"applicationSessions\" USING btree (\"userOpenId\", \"appId\")"
        }
      ]
    },
    {
      "table_schema": "circles_app",
      "table_name": "bookmarks",
      "table_type": "BASE TABLE",
      "rls_enabled": true,
      "rls_forced": false,
      "columns": [
        {
          "name": "id",
          "type": "integer",
          "default": null,
          "identity": "BY DEFAULT",
          "nullable": "NO",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "postId",
          "type": "integer",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "userId",
          "type": "integer",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "createdAt",
          "type": "timestamp with time zone",
          "default": "now()",
          "identity": null,
          "nullable": "NO",
          "udt_name": "timestamptz",
          "udt_schema": "pg_catalog",
          "maxLength": null
        }
      ],
      "constraints": [
        {
          "schema_name": "circles_app",
          "table_name": "bookmarks",
          "constraint_name": "bookmarks_pkey",
          "constraint_type": "p",
          "validated": true,
          "definition": "PRIMARY KEY (id)"
        },
        {
          "schema_name": "circles_app",
          "table_name": "bookmarks",
          "constraint_name": "bookmarks_postId_fkey",
          "constraint_type": "f",
          "validated": true,
          "definition": "FOREIGN KEY (\"postId\") REFERENCES circles_app.posts(id) ON DELETE CASCADE"
        },
        {
          "schema_name": "circles_app",
          "table_name": "bookmarks",
          "constraint_name": "bookmarks_post_user_unique",
          "constraint_type": "u",
          "validated": true,
          "definition": "UNIQUE (\"postId\", \"userId\")"
        },
        {
          "schema_name": "circles_app",
          "table_name": "bookmarks",
          "constraint_name": "bookmarks_userId_fkey",
          "constraint_type": "f",
          "validated": true,
          "definition": "FOREIGN KEY (\"userId\") REFERENCES circles_app.users(id) ON DELETE CASCADE"
        }
      ],
      "policies": [
        {
          "schemaname": "circles_app",
          "tablename": "bookmarks",
          "policyname": "runtime_bookmarks_policy",
          "permissive": "PERMISSIVE",
          "roles": "{circles_app_runtime}",
          "cmd": "ALL",
          "qual": "true",
          "with_check": "true"
        }
      ],
      "indexes": [
        {
          "table_name": "bookmarks",
          "index_name": "bookmarks_pkey",
          "is_unique": true,
          "constraint_backed": true,
          "definition": "CREATE UNIQUE INDEX bookmarks_pkey ON circles_app.bookmarks USING btree (id)"
        },
        {
          "table_name": "bookmarks",
          "index_name": "bookmarks_post_user_unique",
          "is_unique": true,
          "constraint_backed": true,
          "definition": "CREATE UNIQUE INDEX bookmarks_post_user_unique ON circles_app.bookmarks USING btree (\"postId\", \"userId\")"
        },
        {
          "table_name": "bookmarks",
          "index_name": "bookmarks_user_created_idx",
          "is_unique": false,
          "constraint_backed": false,
          "definition": "CREATE INDEX bookmarks_user_created_idx ON circles_app.bookmarks USING btree (\"userId\", \"createdAt\")"
        }
      ]
    },
    {
      "table_schema": "circles_app",
      "table_name": "circles",
      "table_type": "BASE TABLE",
      "rls_enabled": true,
      "rls_forced": false,
      "columns": [
        {
          "name": "id",
          "type": "integer",
          "default": null,
          "identity": "BY DEFAULT",
          "nullable": "NO",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "ownerId",
          "type": "integer",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "name",
          "type": "character varying",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "varchar",
          "udt_schema": "pg_catalog",
          "maxLength": 140
        },
        {
          "name": "description",
          "type": "text",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "text",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "category",
          "type": "character varying",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "varchar",
          "udt_schema": "pg_catalog",
          "maxLength": 80
        },
        {
          "name": "privacy",
          "type": "USER-DEFINED",
          "default": "'public'::circles_app.circle_privacy",
          "identity": null,
          "nullable": "NO",
          "udt_name": "circle_privacy",
          "udt_schema": "circles_app",
          "maxLength": null
        },
        {
          "name": "image",
          "type": "character varying",
          "default": "''::character varying",
          "identity": null,
          "nullable": "NO",
          "udt_name": "varchar",
          "udt_schema": "pg_catalog",
          "maxLength": 2048
        },
        {
          "name": "color",
          "type": "character varying",
          "default": "'#ED604A'::character varying",
          "identity": null,
          "nullable": "NO",
          "udt_name": "varchar",
          "udt_schema": "pg_catalog",
          "maxLength": 32
        },
        {
          "name": "createdAt",
          "type": "timestamp with time zone",
          "default": "now()",
          "identity": null,
          "nullable": "NO",
          "udt_name": "timestamptz",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "updatedAt",
          "type": "timestamp with time zone",
          "default": "now()",
          "identity": null,
          "nullable": "NO",
          "udt_name": "timestamptz",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "welcomeMessage",
          "type": "text",
          "default": "''::text",
          "identity": null,
          "nullable": "NO",
          "udt_name": "text",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "rules",
          "type": "jsonb",
          "default": "'[]'::jsonb",
          "identity": null,
          "nullable": "NO",
          "udt_name": "jsonb",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "pinnedPostId",
          "type": "integer",
          "default": null,
          "identity": null,
          "nullable": "YES",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        }
      ],
      "constraints": [
        {
          "schema_name": "circles_app",
          "table_name": "circles",
          "constraint_name": "circles_home_pinned_post_id_fkey",
          "constraint_type": "f",
          "validated": false,
          "definition": "FOREIGN KEY (\"pinnedPostId\") REFERENCES circles_app.posts(id) ON DELETE SET NULL NOT VALID"
        },
        {
          "schema_name": "circles_app",
          "table_name": "circles",
          "constraint_name": "circles_home_pinned_post_id_positive_check",
          "constraint_type": "c",
          "validated": false,
          "definition": "CHECK (\"pinnedPostId\" IS NULL OR \"pinnedPostId\" > 0) NOT VALID"
        },
        {
          "schema_name": "circles_app",
          "table_name": "circles",
          "constraint_name": "circles_home_rules_check",
          "constraint_type": "c",
          "validated": false,
          "definition": "CHECK (\nCASE\n    WHEN jsonb_typeof(rules) = 'array'::text THEN jsonb_array_length(rules) <= 10 AND NOT jsonb_path_exists(rules, '$[*]?((((@.type() != \"string\" || @ like_regex \"^.{150}.{150}.\" flag \"s\") || @ like_regex \"[\\r\\n]\") || @ like_regex \"^[\\t-\\r    -   ]|[\\t-\\r    -   ]$\") || @ like_regex \"^[\\t-\\r    -   ]*$\")'::jsonpath) AND ((rules ->> 0) IS NULL OR (rules ->> 1) IS NULL OR translate(btrim(rules ->> 0), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text) <> translate(btrim(rules ->> 1), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text)) AND ((rules ->> 0) IS NULL OR (rules ->> 2) IS NULL OR translate(btrim(rules ->> 0), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text) <> translate(btrim(rules ->> 2), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text)) AND ((rules ->> 0) IS NULL OR (rules ->> 3) IS NULL OR translate(btrim(rules ->> 0), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text) <> translate(btrim(rules ->> 3), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text)) AND ((rules ->> 0) IS NULL OR (rules ->> 4) IS NULL OR translate(btrim(rules ->> 0), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text) <> translate(btrim(rules ->> 4), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text)) AND ((rules ->> 0) IS NULL OR (rules ->> 5) IS NULL OR translate(btrim(rules ->> 0), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text) <> translate(btrim(rules ->> 5), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text)) AND ((rules ->> 0) IS NULL OR (rules ->> 6) IS NULL OR translate(btrim(rules ->> 0), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text) <> translate(btrim(rules ->> 6), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text)) AND ((rules ->> 0) IS NULL OR (rules ->> 7) IS NULL OR translate(btrim(rules ->> 0), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text) <> translate(btrim(rules ->> 7), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text)) AND ((rules ->> 0) IS NULL OR (rules ->> 8) IS NULL OR translate(btrim(rules ->> 0), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text) <> translate(btrim(rules ->> 8), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text)) AND ((rules ->> 0) IS NULL OR (rules ->> 9) IS NULL OR translate(btrim(rules ->> 0), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text) <> translate(btrim(rules ->> 9), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text)) AND ((rules ->> 1) IS NULL OR (rules ->> 2) IS NULL OR translate(btrim(rules ->> 1), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text) <> translate(btrim(rules ->> 2), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text)) AND ((rules ->> 1) IS NULL OR (rules ->> 3) IS NULL OR translate(btrim(rules ->> 1), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text) <> translate(btrim(rules ->> 3), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text)) AND ((rules ->> 1) IS NULL OR (rules ->> 4) IS NULL OR translate(btrim(rules ->> 1), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text) <> translate(btrim(rules ->> 4), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text)) AND ((rules ->> 1) IS NULL OR (rules ->> 5) IS NULL OR translate(btrim(rules ->> 1), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text) <> translate(btrim(rules ->> 5), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text)) AND ((rules ->> 1) IS NULL OR (rules ->> 6) IS NULL OR translate(btrim(rules ->> 1), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text) <> translate(btrim(rules ->> 6), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text)) AND ((rules ->> 1) IS NULL OR (rules ->> 7) IS NULL OR translate(btrim(rules ->> 1), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text) <> translate(btrim(rules ->> 7), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text)) AND ((rules ->> 1) IS NULL OR (rules ->> 8) IS NULL OR translate(btrim(rules ->> 1), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text) <> translate(btrim(rules ->> 8), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text)) AND ((rules ->> 1) IS NULL OR (rules ->> 9) IS NULL OR translate(btrim(rules ->> 1), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text) <> translate(btrim(rules ->> 9), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text)) AND ((rules ->> 2) IS NULL OR (rules ->> 3) IS NULL OR translate(btrim(rules ->> 2), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text) <> translate(btrim(rules ->> 3), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text)) AND ((rules ->> 2) IS NULL OR (rules ->> 4) IS NULL OR translate(btrim(rules ->> 2), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text) <> translate(btrim(rules ->> 4), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text)) AND ((rules ->> 2) IS NULL OR (rules ->> 5) IS NULL OR translate(btrim(rules ->> 2), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text) <> translate(btrim(rules ->> 5), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text)) AND ((rules ->> 2) IS NULL OR (rules ->> 6) IS NULL OR translate(btrim(rules ->> 2), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text) <> translate(btrim(rules ->> 6), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text)) AND ((rules ->> 2) IS NULL OR (rules ->> 7) IS NULL OR translate(btrim(rules ->> 2), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text) <> translate(btrim(rules ->> 7), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text)) AND ((rules ->> 2) IS NULL OR (rules ->> 8) IS NULL OR translate(btrim(rules ->> 2), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text) <> translate(btrim(rules ->> 8), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text)) AND ((rules ->> 2) IS NULL OR (rules ->> 9) IS NULL OR translate(btrim(rules ->> 2), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text) <> translate(btrim(rules ->> 9), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text)) AND ((rules ->> 3) IS NULL OR (rules ->> 4) IS NULL OR translate(btrim(rules ->> 3), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text) <> translate(btrim(rules ->> 4), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text)) AND ((rules ->> 3) IS NULL OR (rules ->> 5) IS NULL OR translate(btrim(rules ->> 3), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text) <> translate(btrim(rules ->> 5), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text)) AND ((rules ->> 3) IS NULL OR (rules ->> 6) IS NULL OR translate(btrim(rules ->> 3), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text) <> translate(btrim(rules ->> 6), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text)) AND ((rules ->> 3) IS NULL OR (rules ->> 7) IS NULL OR translate(btrim(rules ->> 3), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text) <> translate(btrim(rules ->> 7), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text)) AND ((rules ->> 3) IS NULL OR (rules ->> 8) IS NULL OR translate(btrim(rules ->> 3), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text) <> translate(btrim(rules ->> 8), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text)) AND ((rules ->> 3) IS NULL OR (rules ->> 9) IS NULL OR translate(btrim(rules ->> 3), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text) <> translate(btrim(rules ->> 9), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text)) AND ((rules ->> 4) IS NULL OR (rules ->> 5) IS NULL OR translate(btrim(rules ->> 4), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text) <> translate(btrim(rules ->> 5), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text)) AND ((rules ->> 4) IS NULL OR (rules ->> 6) IS NULL OR translate(btrim(rules ->> 4), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text) <> translate(btrim(rules ->> 6), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text)) AND ((rules ->> 4) IS NULL OR (rules ->> 7) IS NULL OR translate(btrim(rules ->> 4), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text) <> translate(btrim(rules ->> 7), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text)) AND ((rules ->> 4) IS NULL OR (rules ->> 8) IS NULL OR translate(btrim(rules ->> 4), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text) <> translate(btrim(rules ->> 8), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text)) AND ((rules ->> 4) IS NULL OR (rules ->> 9) IS NULL OR translate(btrim(rules ->> 4), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text) <> translate(btrim(rules ->> 9), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text)) AND ((rules ->> 5) IS NULL OR (rules ->> 6) IS NULL OR translate(btrim(rules ->> 5), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text) <> translate(btrim(rules ->> 6), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text)) AND ((rules ->> 5) IS NULL OR (rules ->> 7) IS NULL OR translate(btrim(rules ->> 5), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text) <> translate(btrim(rules ->> 7), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text)) AND ((rules ->> 5) IS NULL OR (rules ->> 8) IS NULL OR translate(btrim(rules ->> 5), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text) <> translate(btrim(rules ->> 8), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text)) AND ((rules ->> 5) IS NULL OR (rules ->> 9) IS NULL OR translate(btrim(rules ->> 5), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text) <> translate(btrim(rules ->> 9), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text)) AND ((rules ->> 6) IS NULL OR (rules ->> 7) IS NULL OR translate(btrim(rules ->> 6), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text) <> translate(btrim(rules ->> 7), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text)) AND ((rules ->> 6) IS NULL OR (rules ->> 8) IS NULL OR translate(btrim(rules ->> 6), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text) <> translate(btrim(rules ->> 8), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text)) AND ((rules ->> 6) IS NULL OR (rules ->> 9) IS NULL OR translate(btrim(rules ->> 6), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text) <> translate(btrim(rules ->> 9), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text)) AND ((rules ->> 7) IS NULL OR (rules ->> 8) IS NULL OR translate(btrim(rules ->> 7), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text) <> translate(btrim(rules ->> 8), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text)) AND ((rules ->> 7) IS NULL OR (rules ->> 9) IS NULL OR translate(btrim(rules ->> 7), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text) <> translate(btrim(rules ->> 9), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text)) AND ((rules ->> 8) IS NULL OR (rules ->> 9) IS NULL OR translate(btrim(rules ->> 8), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text) <> translate(btrim(rules ->> 9), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'::text, 'abcdefghijklmnopqrstuvwxyz'::text))\n    ELSE false\nEND) NOT VALID"
        },
        {
          "schema_name": "circles_app",
          "table_name": "circles",
          "constraint_name": "circles_home_welcome_message_check",
          "constraint_type": "c",
          "validated": false,
          "definition": "CHECK (char_length(\"welcomeMessage\") <= 2000) NOT VALID"
        },
        {
          "schema_name": "circles_app",
          "table_name": "circles",
          "constraint_name": "circles_ownerId_fkey",
          "constraint_type": "f",
          "validated": true,
          "definition": "FOREIGN KEY (\"ownerId\") REFERENCES circles_app.users(id) ON DELETE RESTRICT"
        },
        {
          "schema_name": "circles_app",
          "table_name": "circles",
          "constraint_name": "circles_pkey",
          "constraint_type": "p",
          "validated": true,
          "definition": "PRIMARY KEY (id)"
        }
      ],
      "policies": [
        {
          "schemaname": "circles_app",
          "tablename": "circles",
          "policyname": "runtime_circles_policy",
          "permissive": "PERMISSIVE",
          "roles": "{circles_app_runtime}",
          "cmd": "ALL",
          "qual": "true",
          "with_check": "true"
        }
      ],
      "indexes": [
        {
          "table_name": "circles",
          "index_name": "circles_category_idx",
          "is_unique": false,
          "constraint_backed": false,
          "definition": "CREATE INDEX circles_category_idx ON circles_app.circles USING btree (category)"
        },
        {
          "table_name": "circles",
          "index_name": "circles_owner_idx",
          "is_unique": false,
          "constraint_backed": false,
          "definition": "CREATE INDEX circles_owner_idx ON circles_app.circles USING btree (\"ownerId\")"
        },
        {
          "table_name": "circles",
          "index_name": "circles_pkey",
          "is_unique": true,
          "constraint_backed": true,
          "definition": "CREATE UNIQUE INDEX circles_pkey ON circles_app.circles USING btree (id)"
        }
      ]
    },
    {
      "table_schema": "circles_app",
      "table_name": "comments",
      "table_type": "BASE TABLE",
      "rls_enabled": true,
      "rls_forced": false,
      "columns": [
        {
          "name": "id",
          "type": "integer",
          "default": null,
          "identity": "BY DEFAULT",
          "nullable": "NO",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "postId",
          "type": "integer",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "authorId",
          "type": "integer",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "text",
          "type": "text",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "text",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "createdAt",
          "type": "timestamp with time zone",
          "default": "now()",
          "identity": null,
          "nullable": "NO",
          "udt_name": "timestamptz",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "updatedAt",
          "type": "timestamp with time zone",
          "default": "now()",
          "identity": null,
          "nullable": "NO",
          "udt_name": "timestamptz",
          "udt_schema": "pg_catalog",
          "maxLength": null
        }
      ],
      "constraints": [
        {
          "schema_name": "circles_app",
          "table_name": "comments",
          "constraint_name": "comments_authorId_fkey",
          "constraint_type": "f",
          "validated": true,
          "definition": "FOREIGN KEY (\"authorId\") REFERENCES circles_app.users(id) ON DELETE CASCADE"
        },
        {
          "schema_name": "circles_app",
          "table_name": "comments",
          "constraint_name": "comments_pkey",
          "constraint_type": "p",
          "validated": true,
          "definition": "PRIMARY KEY (id)"
        },
        {
          "schema_name": "circles_app",
          "table_name": "comments",
          "constraint_name": "comments_postId_fkey",
          "constraint_type": "f",
          "validated": true,
          "definition": "FOREIGN KEY (\"postId\") REFERENCES circles_app.posts(id) ON DELETE CASCADE"
        }
      ],
      "policies": [
        {
          "schemaname": "circles_app",
          "tablename": "comments",
          "policyname": "runtime_comments_policy",
          "permissive": "PERMISSIVE",
          "roles": "{circles_app_runtime}",
          "cmd": "ALL",
          "qual": "true",
          "with_check": "true"
        }
      ],
      "indexes": [
        {
          "table_name": "comments",
          "index_name": "comments_pkey",
          "is_unique": true,
          "constraint_backed": true,
          "definition": "CREATE UNIQUE INDEX comments_pkey ON circles_app.comments USING btree (id)"
        },
        {
          "table_name": "comments",
          "index_name": "comments_post_created_idx",
          "is_unique": false,
          "constraint_backed": false,
          "definition": "CREATE INDEX comments_post_created_idx ON circles_app.comments USING btree (\"postId\", \"createdAt\")"
        }
      ]
    },
    {
      "table_schema": "circles_app",
      "table_name": "conversationParticipants",
      "table_type": "BASE TABLE",
      "rls_enabled": true,
      "rls_forced": false,
      "columns": [
        {
          "name": "id",
          "type": "integer",
          "default": null,
          "identity": "BY DEFAULT",
          "nullable": "NO",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "conversationId",
          "type": "integer",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "userId",
          "type": "integer",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "lastReadMessageId",
          "type": "integer",
          "default": "0",
          "identity": null,
          "nullable": "NO",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "lastReadAt",
          "type": "timestamp with time zone",
          "default": null,
          "identity": null,
          "nullable": "YES",
          "udt_name": "timestamptz",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "createdAt",
          "type": "timestamp with time zone",
          "default": "now()",
          "identity": null,
          "nullable": "NO",
          "udt_name": "timestamptz",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "updatedAt",
          "type": "timestamp with time zone",
          "default": "now()",
          "identity": null,
          "nullable": "NO",
          "udt_name": "timestamptz",
          "udt_schema": "pg_catalog",
          "maxLength": null
        }
      ],
      "constraints": [
        {
          "schema_name": "circles_app",
          "table_name": "conversationParticipants",
          "constraint_name": "conversationParticipants_conversationId_fkey",
          "constraint_type": "f",
          "validated": true,
          "definition": "FOREIGN KEY (\"conversationId\") REFERENCES circles_app.conversations(id) ON DELETE CASCADE"
        },
        {
          "schema_name": "circles_app",
          "table_name": "conversationParticipants",
          "constraint_name": "conversationParticipants_pkey",
          "constraint_type": "p",
          "validated": true,
          "definition": "PRIMARY KEY (id)"
        },
        {
          "schema_name": "circles_app",
          "table_name": "conversationParticipants",
          "constraint_name": "conversationParticipants_userId_fkey",
          "constraint_type": "f",
          "validated": true,
          "definition": "FOREIGN KEY (\"userId\") REFERENCES circles_app.users(id) ON DELETE CASCADE"
        },
        {
          "schema_name": "circles_app",
          "table_name": "conversationParticipants",
          "constraint_name": "conversation_participants_conversation_user_unique",
          "constraint_type": "u",
          "validated": true,
          "definition": "UNIQUE (\"conversationId\", \"userId\")"
        }
      ],
      "policies": [
        {
          "schemaname": "circles_app",
          "tablename": "conversationParticipants",
          "policyname": "runtime_conversation_participants_policy",
          "permissive": "PERMISSIVE",
          "roles": "{circles_app_runtime}",
          "cmd": "ALL",
          "qual": "true",
          "with_check": "true"
        }
      ],
      "indexes": [
        {
          "table_name": "conversationParticipants",
          "index_name": "conversationParticipants_pkey",
          "is_unique": true,
          "constraint_backed": true,
          "definition": "CREATE UNIQUE INDEX \"conversationParticipants_pkey\" ON circles_app.\"conversationParticipants\" USING btree (id)"
        },
        {
          "table_name": "conversationParticipants",
          "index_name": "conversation_participants_conversation_user_unique",
          "is_unique": true,
          "constraint_backed": true,
          "definition": "CREATE UNIQUE INDEX conversation_participants_conversation_user_unique ON circles_app.\"conversationParticipants\" USING btree (\"conversationId\", \"userId\")"
        },
        {
          "table_name": "conversationParticipants",
          "index_name": "conversation_participants_user_idx",
          "is_unique": false,
          "constraint_backed": false,
          "definition": "CREATE INDEX conversation_participants_user_idx ON circles_app.\"conversationParticipants\" USING btree (\"userId\")"
        }
      ]
    },
    {
      "table_schema": "circles_app",
      "table_name": "conversations",
      "table_type": "BASE TABLE",
      "rls_enabled": true,
      "rls_forced": false,
      "columns": [
        {
          "name": "id",
          "type": "integer",
          "default": null,
          "identity": "BY DEFAULT",
          "nullable": "NO",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "kind",
          "type": "USER-DEFINED",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "conversation_kind",
          "udt_schema": "circles_app",
          "maxLength": null
        },
        {
          "name": "directKey",
          "type": "character varying",
          "default": null,
          "identity": null,
          "nullable": "YES",
          "udt_name": "varchar",
          "udt_schema": "pg_catalog",
          "maxLength": 64
        },
        {
          "name": "circleId",
          "type": "integer",
          "default": null,
          "identity": null,
          "nullable": "YES",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "createdAt",
          "type": "timestamp with time zone",
          "default": "now()",
          "identity": null,
          "nullable": "NO",
          "udt_name": "timestamptz",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "updatedAt",
          "type": "timestamp with time zone",
          "default": "now()",
          "identity": null,
          "nullable": "NO",
          "udt_name": "timestamptz",
          "udt_schema": "pg_catalog",
          "maxLength": null
        }
      ],
      "constraints": [
        {
          "schema_name": "circles_app",
          "table_name": "conversations",
          "constraint_name": "conversations_circleId_fkey",
          "constraint_type": "f",
          "validated": true,
          "definition": "FOREIGN KEY (\"circleId\") REFERENCES circles_app.circles(id) ON DELETE CASCADE"
        },
        {
          "schema_name": "circles_app",
          "table_name": "conversations",
          "constraint_name": "conversations_circle_id_unique",
          "constraint_type": "u",
          "validated": true,
          "definition": "UNIQUE (\"circleId\")"
        },
        {
          "schema_name": "circles_app",
          "table_name": "conversations",
          "constraint_name": "conversations_direct_key_unique",
          "constraint_type": "u",
          "validated": true,
          "definition": "UNIQUE (\"directKey\")"
        },
        {
          "schema_name": "circles_app",
          "table_name": "conversations",
          "constraint_name": "conversations_kind_target_check",
          "constraint_type": "c",
          "validated": false,
          "definition": "CHECK (kind = 'direct'::circles_app.conversation_kind AND \"directKey\" IS NOT NULL AND \"circleId\" IS NULL OR kind = 'circle'::circles_app.conversation_kind AND \"directKey\" IS NULL AND \"circleId\" IS NOT NULL) NOT VALID"
        },
        {
          "schema_name": "circles_app",
          "table_name": "conversations",
          "constraint_name": "conversations_pkey",
          "constraint_type": "p",
          "validated": true,
          "definition": "PRIMARY KEY (id)"
        }
      ],
      "policies": [
        {
          "schemaname": "circles_app",
          "tablename": "conversations",
          "policyname": "runtime_conversations_policy",
          "permissive": "PERMISSIVE",
          "roles": "{circles_app_runtime}",
          "cmd": "ALL",
          "qual": "true",
          "with_check": "true"
        }
      ],
      "indexes": [
        {
          "table_name": "conversations",
          "index_name": "conversations_circle_id_unique",
          "is_unique": true,
          "constraint_backed": true,
          "definition": "CREATE UNIQUE INDEX conversations_circle_id_unique ON circles_app.conversations USING btree (\"circleId\")"
        },
        {
          "table_name": "conversations",
          "index_name": "conversations_direct_key_unique",
          "is_unique": true,
          "constraint_backed": true,
          "definition": "CREATE UNIQUE INDEX conversations_direct_key_unique ON circles_app.conversations USING btree (\"directKey\")"
        },
        {
          "table_name": "conversations",
          "index_name": "conversations_kind_updated_idx",
          "is_unique": false,
          "constraint_backed": false,
          "definition": "CREATE INDEX conversations_kind_updated_idx ON circles_app.conversations USING btree (kind, \"updatedAt\")"
        },
        {
          "table_name": "conversations",
          "index_name": "conversations_pkey",
          "is_unique": true,
          "constraint_backed": true,
          "definition": "CREATE UNIQUE INDEX conversations_pkey ON circles_app.conversations USING btree (id)"
        }
      ]
    },
    {
      "table_schema": "circles_app",
      "table_name": "follows",
      "table_type": "BASE TABLE",
      "rls_enabled": true,
      "rls_forced": false,
      "columns": [
        {
          "name": "id",
          "type": "integer",
          "default": null,
          "identity": "BY DEFAULT",
          "nullable": "NO",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "followerId",
          "type": "integer",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "followingId",
          "type": "integer",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "createdAt",
          "type": "timestamp with time zone",
          "default": "now()",
          "identity": null,
          "nullable": "NO",
          "udt_name": "timestamptz",
          "udt_schema": "pg_catalog",
          "maxLength": null
        }
      ],
      "constraints": [
        {
          "schema_name": "circles_app",
          "table_name": "follows",
          "constraint_name": "follows_followerId_fkey",
          "constraint_type": "f",
          "validated": true,
          "definition": "FOREIGN KEY (\"followerId\") REFERENCES circles_app.users(id) ON DELETE CASCADE"
        },
        {
          "schema_name": "circles_app",
          "table_name": "follows",
          "constraint_name": "follows_follower_following_unique",
          "constraint_type": "u",
          "validated": true,
          "definition": "UNIQUE (\"followerId\", \"followingId\")"
        },
        {
          "schema_name": "circles_app",
          "table_name": "follows",
          "constraint_name": "follows_followingId_fkey",
          "constraint_type": "f",
          "validated": true,
          "definition": "FOREIGN KEY (\"followingId\") REFERENCES circles_app.users(id) ON DELETE CASCADE"
        },
        {
          "schema_name": "circles_app",
          "table_name": "follows",
          "constraint_name": "follows_not_self_check",
          "constraint_type": "c",
          "validated": false,
          "definition": "CHECK (\"followerId\" <> \"followingId\") NOT VALID"
        },
        {
          "schema_name": "circles_app",
          "table_name": "follows",
          "constraint_name": "follows_pkey",
          "constraint_type": "p",
          "validated": true,
          "definition": "PRIMARY KEY (id)"
        }
      ],
      "policies": [
        {
          "schemaname": "circles_app",
          "tablename": "follows",
          "policyname": "runtime_follows_policy",
          "permissive": "PERMISSIVE",
          "roles": "{circles_app_runtime}",
          "cmd": "ALL",
          "qual": "true",
          "with_check": "true"
        }
      ],
      "indexes": [
        {
          "table_name": "follows",
          "index_name": "follows_follower_following_unique",
          "is_unique": true,
          "constraint_backed": true,
          "definition": "CREATE UNIQUE INDEX follows_follower_following_unique ON circles_app.follows USING btree (\"followerId\", \"followingId\")"
        },
        {
          "table_name": "follows",
          "index_name": "follows_following_idx",
          "is_unique": false,
          "constraint_backed": false,
          "definition": "CREATE INDEX follows_following_idx ON circles_app.follows USING btree (\"followingId\")"
        },
        {
          "table_name": "follows",
          "index_name": "follows_pkey",
          "is_unique": true,
          "constraint_backed": true,
          "definition": "CREATE UNIQUE INDEX follows_pkey ON circles_app.follows USING btree (id)"
        }
      ]
    },
    {
      "table_schema": "circles_app",
      "table_name": "liveChat",
      "table_type": "BASE TABLE",
      "rls_enabled": true,
      "rls_forced": false,
      "columns": [
        {
          "name": "id",
          "type": "integer",
          "default": null,
          "identity": "BY DEFAULT",
          "nullable": "NO",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "streamId",
          "type": "integer",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "userId",
          "type": "integer",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "userName",
          "type": "character varying",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "varchar",
          "udt_schema": "pg_catalog",
          "maxLength": 160
        },
        {
          "name": "avatar",
          "type": "character varying",
          "default": "''::character varying",
          "identity": null,
          "nullable": "NO",
          "udt_name": "varchar",
          "udt_schema": "pg_catalog",
          "maxLength": 2048
        },
        {
          "name": "text",
          "type": "character varying",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "varchar",
          "udt_schema": "pg_catalog",
          "maxLength": 500
        },
        {
          "name": "createdAt",
          "type": "timestamp with time zone",
          "default": "now()",
          "identity": null,
          "nullable": "NO",
          "udt_name": "timestamptz",
          "udt_schema": "pg_catalog",
          "maxLength": null
        }
      ],
      "constraints": [
        {
          "schema_name": "circles_app",
          "table_name": "liveChat",
          "constraint_name": "liveChat_pkey",
          "constraint_type": "p",
          "validated": true,
          "definition": "PRIMARY KEY (id)"
        }
      ],
      "policies": [
        {
          "schemaname": "circles_app",
          "tablename": "liveChat",
          "policyname": "runtime_live_chat_policy",
          "permissive": "PERMISSIVE",
          "roles": "{circles_app_runtime}",
          "cmd": "ALL",
          "qual": "true",
          "with_check": "true"
        }
      ],
      "indexes": [
        {
          "table_name": "liveChat",
          "index_name": "liveChat_pkey",
          "is_unique": true,
          "constraint_backed": true,
          "definition": "CREATE UNIQUE INDEX \"liveChat_pkey\" ON circles_app.\"liveChat\" USING btree (id)"
        }
      ]
    },
    {
      "table_schema": "circles_app",
      "table_name": "liveSignals",
      "table_type": "BASE TABLE",
      "rls_enabled": true,
      "rls_forced": false,
      "columns": [
        {
          "name": "id",
          "type": "integer",
          "default": null,
          "identity": "BY DEFAULT",
          "nullable": "NO",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "streamId",
          "type": "integer",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "fromId",
          "type": "integer",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "toId",
          "type": "integer",
          "default": null,
          "identity": null,
          "nullable": "YES",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "kind",
          "type": "USER-DEFINED",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "live_signal_kind",
          "udt_schema": "circles_app",
          "maxLength": null
        },
        {
          "name": "fromGeneration",
          "type": "integer",
          "default": "1",
          "identity": null,
          "nullable": "NO",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "toGeneration",
          "type": "integer",
          "default": "1",
          "identity": null,
          "nullable": "NO",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "payload",
          "type": "text",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "text",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "createdAt",
          "type": "timestamp with time zone",
          "default": "now()",
          "identity": null,
          "nullable": "NO",
          "udt_name": "timestamptz",
          "udt_schema": "pg_catalog",
          "maxLength": null
        }
      ],
      "constraints": [
        {
          "schema_name": "circles_app",
          "table_name": "liveSignals",
          "constraint_name": "liveSignals_pkey",
          "constraint_type": "p",
          "validated": true,
          "definition": "PRIMARY KEY (id)"
        }
      ],
      "policies": [
        {
          "schemaname": "circles_app",
          "tablename": "liveSignals",
          "policyname": "runtime_live_signals_policy",
          "permissive": "PERMISSIVE",
          "roles": "{circles_app_runtime}",
          "cmd": "ALL",
          "qual": "true",
          "with_check": "true"
        }
      ],
      "indexes": [
        {
          "table_name": "liveSignals",
          "index_name": "liveSignals_pkey",
          "is_unique": true,
          "constraint_backed": true,
          "definition": "CREATE UNIQUE INDEX \"liveSignals_pkey\" ON circles_app.\"liveSignals\" USING btree (id)"
        }
      ]
    },
    {
      "table_schema": "circles_app",
      "table_name": "liveViewers",
      "table_type": "BASE TABLE",
      "rls_enabled": true,
      "rls_forced": false,
      "columns": [
        {
          "name": "streamId",
          "type": "integer",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "userId",
          "type": "integer",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "joinedAt",
          "type": "timestamp with time zone",
          "default": "now()",
          "identity": null,
          "nullable": "NO",
          "udt_name": "timestamptz",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "lastSeenAt",
          "type": "timestamp with time zone",
          "default": "now()",
          "identity": null,
          "nullable": "NO",
          "udt_name": "timestamptz",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "generation",
          "type": "integer",
          "default": "1",
          "identity": null,
          "nullable": "NO",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "leftAt",
          "type": "timestamp with time zone",
          "default": null,
          "identity": null,
          "nullable": "YES",
          "udt_name": "timestamptz",
          "udt_schema": "pg_catalog",
          "maxLength": null
        }
      ],
      "constraints": [
        {
          "schema_name": "circles_app",
          "table_name": "liveViewers",
          "constraint_name": "liveViewers_pkey",
          "constraint_type": "p",
          "validated": true,
          "definition": "PRIMARY KEY (\"streamId\", \"userId\")"
        }
      ],
      "policies": [
        {
          "schemaname": "circles_app",
          "tablename": "liveViewers",
          "policyname": "runtime_live_viewers_policy",
          "permissive": "PERMISSIVE",
          "roles": "{circles_app_runtime}",
          "cmd": "ALL",
          "qual": "true",
          "with_check": "true"
        }
      ],
      "indexes": [
        {
          "table_name": "liveViewers",
          "index_name": "liveViewers_pkey",
          "is_unique": true,
          "constraint_backed": true,
          "definition": "CREATE UNIQUE INDEX \"liveViewers_pkey\" ON circles_app.\"liveViewers\" USING btree (\"streamId\", \"userId\")"
        }
      ]
    },
    {
      "table_schema": "circles_app",
      "table_name": "memberships",
      "table_type": "BASE TABLE",
      "rls_enabled": true,
      "rls_forced": false,
      "columns": [
        {
          "name": "id",
          "type": "integer",
          "default": null,
          "identity": "BY DEFAULT",
          "nullable": "NO",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "circleId",
          "type": "integer",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "userId",
          "type": "integer",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "role",
          "type": "USER-DEFINED",
          "default": "'member'::circles_app.membership_role",
          "identity": null,
          "nullable": "NO",
          "udt_name": "membership_role",
          "udt_schema": "circles_app",
          "maxLength": null
        },
        {
          "name": "createdAt",
          "type": "timestamp with time zone",
          "default": "now()",
          "identity": null,
          "nullable": "NO",
          "udt_name": "timestamptz",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "updatedAt",
          "type": "timestamp with time zone",
          "default": "now()",
          "identity": null,
          "nullable": "NO",
          "udt_name": "timestamptz",
          "udt_schema": "pg_catalog",
          "maxLength": null
        }
      ],
      "constraints": [
        {
          "schema_name": "circles_app",
          "table_name": "memberships",
          "constraint_name": "memberships_circleId_fkey",
          "constraint_type": "f",
          "validated": true,
          "definition": "FOREIGN KEY (\"circleId\") REFERENCES circles_app.circles(id) ON DELETE CASCADE"
        },
        {
          "schema_name": "circles_app",
          "table_name": "memberships",
          "constraint_name": "memberships_circle_user_unique",
          "constraint_type": "u",
          "validated": true,
          "definition": "UNIQUE (\"circleId\", \"userId\")"
        },
        {
          "schema_name": "circles_app",
          "table_name": "memberships",
          "constraint_name": "memberships_pkey",
          "constraint_type": "p",
          "validated": true,
          "definition": "PRIMARY KEY (id)"
        },
        {
          "schema_name": "circles_app",
          "table_name": "memberships",
          "constraint_name": "memberships_userId_fkey",
          "constraint_type": "f",
          "validated": true,
          "definition": "FOREIGN KEY (\"userId\") REFERENCES circles_app.users(id) ON DELETE CASCADE"
        }
      ],
      "policies": [
        {
          "schemaname": "circles_app",
          "tablename": "memberships",
          "policyname": "runtime_memberships_policy",
          "permissive": "PERMISSIVE",
          "roles": "{circles_app_runtime}",
          "cmd": "ALL",
          "qual": "true",
          "with_check": "true"
        }
      ],
      "indexes": [
        {
          "table_name": "memberships",
          "index_name": "memberships_circle_user_unique",
          "is_unique": true,
          "constraint_backed": true,
          "definition": "CREATE UNIQUE INDEX memberships_circle_user_unique ON circles_app.memberships USING btree (\"circleId\", \"userId\")"
        },
        {
          "table_name": "memberships",
          "index_name": "memberships_pkey",
          "is_unique": true,
          "constraint_backed": true,
          "definition": "CREATE UNIQUE INDEX memberships_pkey ON circles_app.memberships USING btree (id)"
        },
        {
          "table_name": "memberships",
          "index_name": "memberships_user_role_idx",
          "is_unique": false,
          "constraint_backed": false,
          "definition": "CREATE INDEX memberships_user_role_idx ON circles_app.memberships USING btree (\"userId\", role)"
        }
      ]
    },
    {
      "table_schema": "circles_app",
      "table_name": "messages",
      "table_type": "BASE TABLE",
      "rls_enabled": true,
      "rls_forced": false,
      "columns": [
        {
          "name": "id",
          "type": "integer",
          "default": null,
          "identity": "BY DEFAULT",
          "nullable": "NO",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "conversationId",
          "type": "integer",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "authorId",
          "type": "integer",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "text",
          "type": "text",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "text",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "media",
          "type": "character varying",
          "default": null,
          "identity": null,
          "nullable": "YES",
          "udt_name": "varchar",
          "udt_schema": "pg_catalog",
          "maxLength": 2048
        },
        {
          "name": "createdAt",
          "type": "timestamp with time zone",
          "default": "now()",
          "identity": null,
          "nullable": "NO",
          "udt_name": "timestamptz",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "clientMessageId",
          "type": "character varying",
          "default": null,
          "identity": null,
          "nullable": "YES",
          "udt_name": "varchar",
          "udt_schema": "pg_catalog",
          "maxLength": 96
        }
      ],
      "constraints": [
        {
          "schema_name": "circles_app",
          "table_name": "messages",
          "constraint_name": "messages_authorId_fkey",
          "constraint_type": "f",
          "validated": true,
          "definition": "FOREIGN KEY (\"authorId\") REFERENCES circles_app.users(id) ON DELETE CASCADE"
        },
        {
          "schema_name": "circles_app",
          "table_name": "messages",
          "constraint_name": "messages_author_authorized_trigger",
          "constraint_type": "t",
          "validated": true,
          "definition": "TRIGGER DEFERRABLE"
        },
        {
          "schema_name": "circles_app",
          "table_name": "messages",
          "constraint_name": "messages_client_message_id_check",
          "constraint_type": "c",
          "validated": false,
          "definition": "CHECK (\"clientMessageId\" IS NULL OR \"clientMessageId\"::text ~ '^[A-Za-z0-9][A-Za-z0-9_-]{15,95}$'::text) NOT VALID"
        },
        {
          "schema_name": "circles_app",
          "table_name": "messages",
          "constraint_name": "messages_content_check",
          "constraint_type": "c",
          "validated": false,
          "definition": "CHECK (btrim(text) <> ''::text OR media IS NOT NULL) NOT VALID"
        },
        {
          "schema_name": "circles_app",
          "table_name": "messages",
          "constraint_name": "messages_conversationId_fkey",
          "constraint_type": "f",
          "validated": true,
          "definition": "FOREIGN KEY (\"conversationId\") REFERENCES circles_app.conversations(id) ON DELETE CASCADE"
        },
        {
          "schema_name": "circles_app",
          "table_name": "messages",
          "constraint_name": "messages_pkey",
          "constraint_type": "p",
          "validated": true,
          "definition": "PRIMARY KEY (id)"
        }
      ],
      "policies": [
        {
          "schemaname": "circles_app",
          "tablename": "messages",
          "policyname": "runtime_messages_policy",
          "permissive": "PERMISSIVE",
          "roles": "{circles_app_runtime}",
          "cmd": "ALL",
          "qual": "true",
          "with_check": "true"
        }
      ],
      "indexes": [
        {
          "table_name": "messages",
          "index_name": "messages_conversation_author_client_message_id_unique",
          "is_unique": true,
          "constraint_backed": false,
          "definition": "CREATE UNIQUE INDEX messages_conversation_author_client_message_id_unique ON circles_app.messages USING btree (\"conversationId\", \"authorId\", \"clientMessageId\") WHERE (\"clientMessageId\" IS NOT NULL)"
        },
        {
          "table_name": "messages",
          "index_name": "messages_conversation_created_idx",
          "is_unique": false,
          "constraint_backed": false,
          "definition": "CREATE INDEX messages_conversation_created_idx ON circles_app.messages USING btree (\"conversationId\", \"createdAt\")"
        },
        {
          "table_name": "messages",
          "index_name": "messages_pkey",
          "is_unique": true,
          "constraint_backed": true,
          "definition": "CREATE UNIQUE INDEX messages_pkey ON circles_app.messages USING btree (id)"
        }
      ]
    },
    {
      "table_schema": "circles_app",
      "table_name": "moderationActions",
      "table_type": "BASE TABLE",
      "rls_enabled": true,
      "rls_forced": true,
      "columns": [
        {
          "name": "id",
          "type": "integer",
          "default": null,
          "identity": "BY DEFAULT",
          "nullable": "NO",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "caseId",
          "type": "integer",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "reviewerId",
          "type": "integer",
          "default": null,
          "identity": null,
          "nullable": "YES",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "decision",
          "type": "character varying",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "varchar",
          "udt_schema": "pg_catalog",
          "maxLength": 16
        },
        {
          "name": "note",
          "type": "character varying",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "varchar",
          "udt_schema": "pg_catalog",
          "maxLength": 500
        },
        {
          "name": "createdAt",
          "type": "timestamp with time zone",
          "default": "now()",
          "identity": null,
          "nullable": "NO",
          "udt_name": "timestamptz",
          "udt_schema": "pg_catalog",
          "maxLength": null
        }
      ],
      "constraints": [
        {
          "schema_name": "circles_app",
          "table_name": "moderationActions",
          "constraint_name": "moderationActions_caseId_fkey",
          "constraint_type": "f",
          "validated": true,
          "definition": "FOREIGN KEY (\"caseId\") REFERENCES circles_app.\"moderationCases\"(id) ON DELETE CASCADE"
        },
        {
          "schema_name": "circles_app",
          "table_name": "moderationActions",
          "constraint_name": "moderationActions_pkey",
          "constraint_type": "p",
          "validated": true,
          "definition": "PRIMARY KEY (id)"
        },
        {
          "schema_name": "circles_app",
          "table_name": "moderationActions",
          "constraint_name": "moderationActions_reviewerId_fkey",
          "constraint_type": "f",
          "validated": true,
          "definition": "FOREIGN KEY (\"reviewerId\") REFERENCES circles_app.users(id) ON DELETE SET NULL"
        },
        {
          "schema_name": "circles_app",
          "table_name": "moderationActions",
          "constraint_name": "moderation_actions_case_unique",
          "constraint_type": "u",
          "validated": true,
          "definition": "UNIQUE (\"caseId\")"
        },
        {
          "schema_name": "circles_app",
          "table_name": "moderationActions",
          "constraint_name": "moderation_actions_decision_check",
          "constraint_type": "c",
          "validated": true,
          "definition": "CHECK (decision::text = ANY (ARRAY['keep'::character varying, 'remove'::character varying]::text[]))"
        }
      ],
      "policies": [
        {
          "schemaname": "circles_app",
          "tablename": "moderationActions",
          "policyname": "runtime_moderation_actions_policy",
          "permissive": "PERMISSIVE",
          "roles": "{circles_app_runtime}",
          "cmd": "ALL",
          "qual": "true",
          "with_check": "true"
        }
      ],
      "indexes": [
        {
          "table_name": "moderationActions",
          "index_name": "moderationActions_pkey",
          "is_unique": true,
          "constraint_backed": true,
          "definition": "CREATE UNIQUE INDEX \"moderationActions_pkey\" ON circles_app.\"moderationActions\" USING btree (id)"
        },
        {
          "table_name": "moderationActions",
          "index_name": "moderation_actions_case_id_desc_idx",
          "is_unique": false,
          "constraint_backed": false,
          "definition": "CREATE INDEX moderation_actions_case_id_desc_idx ON circles_app.\"moderationActions\" USING btree (\"caseId\", id DESC)"
        },
        {
          "table_name": "moderationActions",
          "index_name": "moderation_actions_case_unique",
          "is_unique": true,
          "constraint_backed": true,
          "definition": "CREATE UNIQUE INDEX moderation_actions_case_unique ON circles_app.\"moderationActions\" USING btree (\"caseId\")"
        },
        {
          "table_name": "moderationActions",
          "index_name": "moderation_actions_reviewer_idx",
          "is_unique": false,
          "constraint_backed": false,
          "definition": "CREATE INDEX moderation_actions_reviewer_idx ON circles_app.\"moderationActions\" USING btree (\"reviewerId\")"
        }
      ]
    },
    {
      "table_schema": "circles_app",
      "table_name": "moderationCases",
      "table_type": "BASE TABLE",
      "rls_enabled": true,
      "rls_forced": true,
      "columns": [
        {
          "name": "id",
          "type": "integer",
          "default": null,
          "identity": "BY DEFAULT",
          "nullable": "NO",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "circleId",
          "type": "integer",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "postId",
          "type": "integer",
          "default": null,
          "identity": null,
          "nullable": "YES",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "sourcePostId",
          "type": "integer",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "subjectUserId",
          "type": "integer",
          "default": null,
          "identity": null,
          "nullable": "YES",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "status",
          "type": "character varying",
          "default": "'open'::character varying",
          "identity": null,
          "nullable": "NO",
          "udt_name": "varchar",
          "udt_schema": "pg_catalog",
          "maxLength": 16
        },
        {
          "name": "reportCount",
          "type": "integer",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "reasons",
          "type": "jsonb",
          "default": "'[]'::jsonb",
          "identity": null,
          "nullable": "NO",
          "udt_name": "jsonb",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "createdAt",
          "type": "timestamp with time zone",
          "default": "now()",
          "identity": null,
          "nullable": "NO",
          "udt_name": "timestamptz",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "lastReportedAt",
          "type": "timestamp with time zone",
          "default": "now()",
          "identity": null,
          "nullable": "NO",
          "udt_name": "timestamptz",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "resolvedAt",
          "type": "timestamp with time zone",
          "default": null,
          "identity": null,
          "nullable": "YES",
          "udt_name": "timestamptz",
          "udt_schema": "pg_catalog",
          "maxLength": null
        }
      ],
      "constraints": [
        {
          "schema_name": "circles_app",
          "table_name": "moderationCases",
          "constraint_name": "moderationCases_circleId_fkey",
          "constraint_type": "f",
          "validated": true,
          "definition": "FOREIGN KEY (\"circleId\") REFERENCES circles_app.circles(id) ON DELETE CASCADE"
        },
        {
          "schema_name": "circles_app",
          "table_name": "moderationCases",
          "constraint_name": "moderationCases_pkey",
          "constraint_type": "p",
          "validated": true,
          "definition": "PRIMARY KEY (id)"
        },
        {
          "schema_name": "circles_app",
          "table_name": "moderationCases",
          "constraint_name": "moderationCases_postId_fkey",
          "constraint_type": "f",
          "validated": true,
          "definition": "FOREIGN KEY (\"postId\") REFERENCES circles_app.posts(id) ON DELETE SET NULL"
        },
        {
          "schema_name": "circles_app",
          "table_name": "moderationCases",
          "constraint_name": "moderationCases_subjectUserId_fkey",
          "constraint_type": "f",
          "validated": true,
          "definition": "FOREIGN KEY (\"subjectUserId\") REFERENCES circles_app.users(id) ON DELETE SET NULL"
        },
        {
          "schema_name": "circles_app",
          "table_name": "moderationCases",
          "constraint_name": "moderation_cases_circle_source_post_unique",
          "constraint_type": "u",
          "validated": true,
          "definition": "UNIQUE (\"circleId\", \"sourcePostId\")"
        },
        {
          "schema_name": "circles_app",
          "table_name": "moderationCases",
          "constraint_name": "moderation_cases_reasons_array_check",
          "constraint_type": "c",
          "validated": true,
          "definition": "CHECK (jsonb_typeof(reasons) = 'array'::text AND jsonb_array_length(reasons) <= 20)"
        },
        {
          "schema_name": "circles_app",
          "table_name": "moderationCases",
          "constraint_name": "moderation_cases_report_count_positive_check",
          "constraint_type": "c",
          "validated": true,
          "definition": "CHECK (\"reportCount\" > 0)"
        },
        {
          "schema_name": "circles_app",
          "table_name": "moderationCases",
          "constraint_name": "moderation_cases_source_post_positive_check",
          "constraint_type": "c",
          "validated": true,
          "definition": "CHECK (\"sourcePostId\" > 0)"
        },
        {
          "schema_name": "circles_app",
          "table_name": "moderationCases",
          "constraint_name": "moderation_cases_status_check",
          "constraint_type": "c",
          "validated": true,
          "definition": "CHECK (status::text = ANY (ARRAY['open'::character varying, 'kept'::character varying, 'removed'::character varying]::text[]))"
        }
      ],
      "policies": [
        {
          "schemaname": "circles_app",
          "tablename": "moderationCases",
          "policyname": "runtime_moderation_cases_policy",
          "permissive": "PERMISSIVE",
          "roles": "{circles_app_runtime}",
          "cmd": "ALL",
          "qual": "true",
          "with_check": "true"
        }
      ],
      "indexes": [
        {
          "table_name": "moderationCases",
          "index_name": "moderationCases_pkey",
          "is_unique": true,
          "constraint_backed": true,
          "definition": "CREATE UNIQUE INDEX \"moderationCases_pkey\" ON circles_app.\"moderationCases\" USING btree (id)"
        },
        {
          "table_name": "moderationCases",
          "index_name": "moderation_cases_circle_source_post_unique",
          "is_unique": true,
          "constraint_backed": true,
          "definition": "CREATE UNIQUE INDEX moderation_cases_circle_source_post_unique ON circles_app.\"moderationCases\" USING btree (\"circleId\", \"sourcePostId\")"
        },
        {
          "table_name": "moderationCases",
          "index_name": "moderation_cases_circle_status_id_idx",
          "is_unique": false,
          "constraint_backed": false,
          "definition": "CREATE INDEX moderation_cases_circle_status_id_idx ON circles_app.\"moderationCases\" USING btree (\"circleId\", status, id DESC)"
        },
        {
          "table_name": "moderationCases",
          "index_name": "moderation_cases_post_idx",
          "is_unique": false,
          "constraint_backed": false,
          "definition": "CREATE INDEX moderation_cases_post_idx ON circles_app.\"moderationCases\" USING btree (\"postId\")"
        }
      ]
    },
    {
      "table_schema": "circles_app",
      "table_name": "posts",
      "table_type": "BASE TABLE",
      "rls_enabled": true,
      "rls_forced": false,
      "columns": [
        {
          "name": "id",
          "type": "integer",
          "default": null,
          "identity": "BY DEFAULT",
          "nullable": "NO",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "authorId",
          "type": "integer",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "circleId",
          "type": "integer",
          "default": null,
          "identity": null,
          "nullable": "YES",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "text",
          "type": "text",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "text",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "media",
          "type": "character varying",
          "default": null,
          "identity": null,
          "nullable": "YES",
          "udt_name": "varchar",
          "udt_schema": "pg_catalog",
          "maxLength": 2048
        },
        {
          "name": "mediaType",
          "type": "USER-DEFINED",
          "default": "'text'::circles_app.media_type",
          "identity": null,
          "nullable": "NO",
          "udt_name": "media_type",
          "udt_schema": "circles_app",
          "maxLength": null
        },
        {
          "name": "createdAt",
          "type": "timestamp with time zone",
          "default": "now()",
          "identity": null,
          "nullable": "NO",
          "udt_name": "timestamptz",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "updatedAt",
          "type": "timestamp with time zone",
          "default": "now()",
          "identity": null,
          "nullable": "NO",
          "udt_name": "timestamptz",
          "udt_schema": "pg_catalog",
          "maxLength": null
        }
      ],
      "constraints": [
        {
          "schema_name": "circles_app",
          "table_name": "posts",
          "constraint_name": "posts_authorId_fkey",
          "constraint_type": "f",
          "validated": true,
          "definition": "FOREIGN KEY (\"authorId\") REFERENCES circles_app.users(id) ON DELETE CASCADE"
        },
        {
          "schema_name": "circles_app",
          "table_name": "posts",
          "constraint_name": "posts_circleId_fkey",
          "constraint_type": "f",
          "validated": true,
          "definition": "FOREIGN KEY (\"circleId\") REFERENCES circles_app.circles(id) ON DELETE CASCADE"
        },
        {
          "schema_name": "circles_app",
          "table_name": "posts",
          "constraint_name": "posts_pkey",
          "constraint_type": "p",
          "validated": true,
          "definition": "PRIMARY KEY (id)"
        }
      ],
      "policies": [
        {
          "schemaname": "circles_app",
          "tablename": "posts",
          "policyname": "runtime_posts_policy",
          "permissive": "PERMISSIVE",
          "roles": "{circles_app_runtime}",
          "cmd": "ALL",
          "qual": "true",
          "with_check": "true"
        }
      ],
      "indexes": [
        {
          "table_name": "posts",
          "index_name": "posts_author_created_idx",
          "is_unique": false,
          "constraint_backed": false,
          "definition": "CREATE INDEX posts_author_created_idx ON circles_app.posts USING btree (\"authorId\", \"createdAt\")"
        },
        {
          "table_name": "posts",
          "index_name": "posts_circle_created_idx",
          "is_unique": false,
          "constraint_backed": false,
          "definition": "CREATE INDEX posts_circle_created_idx ON circles_app.posts USING btree (\"circleId\", \"createdAt\")"
        },
        {
          "table_name": "posts",
          "index_name": "posts_created_at_idx",
          "is_unique": false,
          "constraint_backed": false,
          "definition": "CREATE INDEX posts_created_at_idx ON circles_app.posts USING btree (\"createdAt\")"
        },
        {
          "table_name": "posts",
          "index_name": "posts_pkey",
          "is_unique": true,
          "constraint_backed": true,
          "definition": "CREATE UNIQUE INDEX posts_pkey ON circles_app.posts USING btree (id)"
        }
      ]
    },
    {
      "table_schema": "circles_app",
      "table_name": "profiles",
      "table_type": "BASE TABLE",
      "rls_enabled": true,
      "rls_forced": false,
      "columns": [
        {
          "name": "id",
          "type": "integer",
          "default": null,
          "identity": "BY DEFAULT",
          "nullable": "NO",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "userId",
          "type": "integer",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "name",
          "type": "character varying",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "varchar",
          "udt_schema": "pg_catalog",
          "maxLength": 120
        },
        {
          "name": "handle",
          "type": "character varying",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "varchar",
          "udt_schema": "pg_catalog",
          "maxLength": 48
        },
        {
          "name": "bio",
          "type": "text",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "text",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "avatar",
          "type": "character varying",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "varchar",
          "udt_schema": "pg_catalog",
          "maxLength": 2048
        },
        {
          "name": "cover",
          "type": "character varying",
          "default": null,
          "identity": null,
          "nullable": "YES",
          "udt_name": "varchar",
          "udt_schema": "pg_catalog",
          "maxLength": 2048
        },
        {
          "name": "createdAt",
          "type": "timestamp with time zone",
          "default": "now()",
          "identity": null,
          "nullable": "NO",
          "udt_name": "timestamptz",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "updatedAt",
          "type": "timestamp with time zone",
          "default": "now()",
          "identity": null,
          "nullable": "NO",
          "udt_name": "timestamptz",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "interests",
          "type": "jsonb",
          "default": "'[]'::jsonb",
          "identity": null,
          "nullable": "NO",
          "udt_name": "jsonb",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "onboardingStep",
          "type": "character varying",
          "default": "'interests'::character varying",
          "identity": null,
          "nullable": "NO",
          "udt_name": "varchar",
          "udt_schema": "pg_catalog",
          "maxLength": 16
        },
        {
          "name": "onboardingCompletedAt",
          "type": "timestamp with time zone",
          "default": null,
          "identity": null,
          "nullable": "YES",
          "udt_name": "timestamptz",
          "udt_schema": "pg_catalog",
          "maxLength": null
        }
      ],
      "constraints": [
        {
          "schema_name": "circles_app",
          "table_name": "profiles",
          "constraint_name": "profiles_onboarding_completion_check",
          "constraint_type": "c",
          "validated": false,
          "definition": "CHECK ((\"onboardingStep\"::text = 'complete'::text) = (\"onboardingCompletedAt\" IS NOT NULL)) NOT VALID"
        },
        {
          "schema_name": "circles_app",
          "table_name": "profiles",
          "constraint_name": "profiles_onboarding_interests_check",
          "constraint_type": "c",
          "validated": false,
          "definition": "CHECK (\nCASE\n    WHEN jsonb_typeof(interests) = 'array'::text THEN jsonb_array_length(interests) <= 6 AND interests <@ '[\"lifestyle\", \"outdoors\", \"design\", \"photography\", \"fitness\", \"music\", \"food\", \"travel\", \"books\", \"gaming\", \"technology\", \"art\"]'::jsonb AND interests::text !~ '\"lifestyle\".*\"lifestyle\"'::text AND interests::text !~ '\"outdoors\".*\"outdoors\"'::text AND interests::text !~ '\"design\".*\"design\"'::text AND interests::text !~ '\"photography\".*\"photography\"'::text AND interests::text !~ '\"fitness\".*\"fitness\"'::text AND interests::text !~ '\"music\".*\"music\"'::text AND interests::text !~ '\"food\".*\"food\"'::text AND interests::text !~ '\"travel\".*\"travel\"'::text AND interests::text !~ '\"books\".*\"books\"'::text AND interests::text !~ '\"gaming\".*\"gaming\"'::text AND interests::text !~ '\"technology\".*\"technology\"'::text AND interests::text !~ '\"art\".*\"art\"'::text\n    ELSE false\nEND) NOT VALID"
        },
        {
          "schema_name": "circles_app",
          "table_name": "profiles",
          "constraint_name": "profiles_onboarding_step_check",
          "constraint_type": "c",
          "validated": false,
          "definition": "CHECK (\"onboardingStep\"::text = ANY (ARRAY['interests'::character varying, 'circles'::character varying, 'first-post'::character varying, 'complete'::character varying]::text[])) NOT VALID"
        },
        {
          "schema_name": "circles_app",
          "table_name": "profiles",
          "constraint_name": "profiles_pkey",
          "constraint_type": "p",
          "validated": true,
          "definition": "PRIMARY KEY (id)"
        },
        {
          "schema_name": "circles_app",
          "table_name": "profiles",
          "constraint_name": "profiles_userId_fkey",
          "constraint_type": "f",
          "validated": true,
          "definition": "FOREIGN KEY (\"userId\") REFERENCES circles_app.users(id) ON DELETE CASCADE"
        },
        {
          "schema_name": "circles_app",
          "table_name": "profiles",
          "constraint_name": "profiles_user_id_unique",
          "constraint_type": "u",
          "validated": true,
          "definition": "UNIQUE (\"userId\")"
        }
      ],
      "policies": [
        {
          "schemaname": "circles_app",
          "tablename": "profiles",
          "policyname": "runtime_profiles_policy",
          "permissive": "PERMISSIVE",
          "roles": "{circles_app_runtime}",
          "cmd": "ALL",
          "qual": "true",
          "with_check": "true"
        }
      ],
      "indexes": [
        {
          "table_name": "profiles",
          "index_name": "profiles_handle_ci_unique",
          "is_unique": true,
          "constraint_backed": false,
          "definition": "CREATE UNIQUE INDEX profiles_handle_ci_unique ON circles_app.profiles USING btree (lower((handle)::text))"
        },
        {
          "table_name": "profiles",
          "index_name": "profiles_pkey",
          "is_unique": true,
          "constraint_backed": true,
          "definition": "CREATE UNIQUE INDEX profiles_pkey ON circles_app.profiles USING btree (id)"
        },
        {
          "table_name": "profiles",
          "index_name": "profiles_user_id_unique",
          "is_unique": true,
          "constraint_backed": true,
          "definition": "CREATE UNIQUE INDEX profiles_user_id_unique ON circles_app.profiles USING btree (\"userId\")"
        }
      ]
    },
    {
      "table_schema": "circles_app",
      "table_name": "reactions",
      "table_type": "BASE TABLE",
      "rls_enabled": true,
      "rls_forced": false,
      "columns": [
        {
          "name": "id",
          "type": "integer",
          "default": null,
          "identity": "BY DEFAULT",
          "nullable": "NO",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "postId",
          "type": "integer",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "userId",
          "type": "integer",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "type",
          "type": "USER-DEFINED",
          "default": "'like'::circles_app.reaction_type",
          "identity": null,
          "nullable": "NO",
          "udt_name": "reaction_type",
          "udt_schema": "circles_app",
          "maxLength": null
        },
        {
          "name": "createdAt",
          "type": "timestamp with time zone",
          "default": "now()",
          "identity": null,
          "nullable": "NO",
          "udt_name": "timestamptz",
          "udt_schema": "pg_catalog",
          "maxLength": null
        }
      ],
      "constraints": [
        {
          "schema_name": "circles_app",
          "table_name": "reactions",
          "constraint_name": "reactions_pkey",
          "constraint_type": "p",
          "validated": true,
          "definition": "PRIMARY KEY (id)"
        },
        {
          "schema_name": "circles_app",
          "table_name": "reactions",
          "constraint_name": "reactions_postId_fkey",
          "constraint_type": "f",
          "validated": true,
          "definition": "FOREIGN KEY (\"postId\") REFERENCES circles_app.posts(id) ON DELETE CASCADE"
        },
        {
          "schema_name": "circles_app",
          "table_name": "reactions",
          "constraint_name": "reactions_post_user_unique",
          "constraint_type": "u",
          "validated": true,
          "definition": "UNIQUE (\"postId\", \"userId\")"
        },
        {
          "schema_name": "circles_app",
          "table_name": "reactions",
          "constraint_name": "reactions_userId_fkey",
          "constraint_type": "f",
          "validated": true,
          "definition": "FOREIGN KEY (\"userId\") REFERENCES circles_app.users(id) ON DELETE CASCADE"
        }
      ],
      "policies": [
        {
          "schemaname": "circles_app",
          "tablename": "reactions",
          "policyname": "runtime_reactions_policy",
          "permissive": "PERMISSIVE",
          "roles": "{circles_app_runtime}",
          "cmd": "ALL",
          "qual": "true",
          "with_check": "true"
        }
      ],
      "indexes": [
        {
          "table_name": "reactions",
          "index_name": "reactions_pkey",
          "is_unique": true,
          "constraint_backed": true,
          "definition": "CREATE UNIQUE INDEX reactions_pkey ON circles_app.reactions USING btree (id)"
        },
        {
          "table_name": "reactions",
          "index_name": "reactions_post_user_unique",
          "is_unique": true,
          "constraint_backed": true,
          "definition": "CREATE UNIQUE INDEX reactions_post_user_unique ON circles_app.reactions USING btree (\"postId\", \"userId\")"
        },
        {
          "table_name": "reactions",
          "index_name": "reactions_user_idx",
          "is_unique": false,
          "constraint_backed": false,
          "definition": "CREATE INDEX reactions_user_idx ON circles_app.reactions USING btree (\"userId\")"
        }
      ]
    },
    {
      "table_schema": "circles_app",
      "table_name": "reports",
      "table_type": "BASE TABLE",
      "rls_enabled": true,
      "rls_forced": false,
      "columns": [
        {
          "name": "id",
          "type": "integer",
          "default": null,
          "identity": "BY DEFAULT",
          "nullable": "NO",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "postId",
          "type": "integer",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "reporterId",
          "type": "integer",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "reason",
          "type": "character varying",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "varchar",
          "udt_schema": "pg_catalog",
          "maxLength": 500
        },
        {
          "name": "createdAt",
          "type": "timestamp with time zone",
          "default": "now()",
          "identity": null,
          "nullable": "NO",
          "udt_name": "timestamptz",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "updatedAt",
          "type": "timestamp with time zone",
          "default": "now()",
          "identity": null,
          "nullable": "NO",
          "udt_name": "timestamptz",
          "udt_schema": "pg_catalog",
          "maxLength": null
        }
      ],
      "constraints": [
        {
          "schema_name": "circles_app",
          "table_name": "reports",
          "constraint_name": "reports_pkey",
          "constraint_type": "p",
          "validated": true,
          "definition": "PRIMARY KEY (id)"
        },
        {
          "schema_name": "circles_app",
          "table_name": "reports",
          "constraint_name": "reports_postId_fkey",
          "constraint_type": "f",
          "validated": true,
          "definition": "FOREIGN KEY (\"postId\") REFERENCES circles_app.posts(id) ON DELETE CASCADE"
        },
        {
          "schema_name": "circles_app",
          "table_name": "reports",
          "constraint_name": "reports_post_reporter_unique",
          "constraint_type": "u",
          "validated": true,
          "definition": "UNIQUE (\"postId\", \"reporterId\")"
        },
        {
          "schema_name": "circles_app",
          "table_name": "reports",
          "constraint_name": "reports_reporterId_fkey",
          "constraint_type": "f",
          "validated": true,
          "definition": "FOREIGN KEY (\"reporterId\") REFERENCES circles_app.users(id) ON DELETE CASCADE"
        }
      ],
      "policies": [
        {
          "schemaname": "circles_app",
          "tablename": "reports",
          "policyname": "runtime_reports_policy",
          "permissive": "PERMISSIVE",
          "roles": "{circles_app_runtime}",
          "cmd": "ALL",
          "qual": "true",
          "with_check": "true"
        }
      ],
      "indexes": [
        {
          "table_name": "reports",
          "index_name": "reports_pkey",
          "is_unique": true,
          "constraint_backed": true,
          "definition": "CREATE UNIQUE INDEX reports_pkey ON circles_app.reports USING btree (id)"
        },
        {
          "table_name": "reports",
          "index_name": "reports_post_idx",
          "is_unique": false,
          "constraint_backed": false,
          "definition": "CREATE INDEX reports_post_idx ON circles_app.reports USING btree (\"postId\")"
        },
        {
          "table_name": "reports",
          "index_name": "reports_post_reporter_unique",
          "is_unique": true,
          "constraint_backed": true,
          "definition": "CREATE UNIQUE INDEX reports_post_reporter_unique ON circles_app.reports USING btree (\"postId\", \"reporterId\")"
        }
      ]
    },
    {
      "table_schema": "circles_app",
      "table_name": "socialSeedMarkers",
      "table_type": "BASE TABLE",
      "rls_enabled": true,
      "rls_forced": false,
      "columns": [
        {
          "name": "key",
          "type": "character varying",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "varchar",
          "udt_schema": "pg_catalog",
          "maxLength": 100
        },
        {
          "name": "completedAt",
          "type": "timestamp with time zone",
          "default": "now()",
          "identity": null,
          "nullable": "NO",
          "udt_name": "timestamptz",
          "udt_schema": "pg_catalog",
          "maxLength": null
        }
      ],
      "constraints": [
        {
          "schema_name": "circles_app",
          "table_name": "socialSeedMarkers",
          "constraint_name": "socialSeedMarkers_pkey",
          "constraint_type": "p",
          "validated": true,
          "definition": "PRIMARY KEY (key)"
        }
      ],
      "policies": [
        {
          "schemaname": "circles_app",
          "tablename": "socialSeedMarkers",
          "policyname": "runtime_social_seed_markers_policy",
          "permissive": "PERMISSIVE",
          "roles": "{circles_app_runtime}",
          "cmd": "ALL",
          "qual": "true",
          "with_check": "true"
        }
      ],
      "indexes": [
        {
          "table_name": "socialSeedMarkers",
          "index_name": "socialSeedMarkers_pkey",
          "is_unique": true,
          "constraint_backed": true,
          "definition": "CREATE UNIQUE INDEX \"socialSeedMarkers_pkey\" ON circles_app.\"socialSeedMarkers\" USING btree (key)"
        }
      ]
    },
    {
      "table_schema": "circles_app",
      "table_name": "socialUploads",
      "table_type": "BASE TABLE",
      "rls_enabled": true,
      "rls_forced": false,
      "columns": [
        {
          "name": "id",
          "type": "integer",
          "default": null,
          "identity": "BY DEFAULT",
          "nullable": "NO",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "userId",
          "type": "integer",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "storageKey",
          "type": "character varying",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "varchar",
          "udt_schema": "pg_catalog",
          "maxLength": 1024
        },
        {
          "name": "url",
          "type": "character varying",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "varchar",
          "udt_schema": "pg_catalog",
          "maxLength": 2048
        },
        {
          "name": "mimeType",
          "type": "character varying",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "varchar",
          "udt_schema": "pg_catalog",
          "maxLength": 128
        },
        {
          "name": "bytes",
          "type": "integer",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "createdAt",
          "type": "timestamp with time zone",
          "default": "now()",
          "identity": null,
          "nullable": "NO",
          "udt_name": "timestamptz",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "claimedAt",
          "type": "timestamp with time zone",
          "default": null,
          "identity": null,
          "nullable": "YES",
          "udt_name": "timestamptz",
          "udt_schema": "pg_catalog",
          "maxLength": null
        }
      ],
      "constraints": [
        {
          "schema_name": "circles_app",
          "table_name": "socialUploads",
          "constraint_name": "socialUploads_pkey",
          "constraint_type": "p",
          "validated": true,
          "definition": "PRIMARY KEY (id)"
        },
        {
          "schema_name": "circles_app",
          "table_name": "socialUploads",
          "constraint_name": "socialUploads_userId_fkey",
          "constraint_type": "f",
          "validated": true,
          "definition": "FOREIGN KEY (\"userId\") REFERENCES circles_app.users(id) ON DELETE CASCADE"
        },
        {
          "schema_name": "circles_app",
          "table_name": "socialUploads",
          "constraint_name": "social_uploads_storage_key_unique",
          "constraint_type": "u",
          "validated": true,
          "definition": "UNIQUE (\"storageKey\")"
        }
      ],
      "policies": [
        {
          "schemaname": "circles_app",
          "tablename": "socialUploads",
          "policyname": "runtime_social_uploads_policy",
          "permissive": "PERMISSIVE",
          "roles": "{circles_app_runtime}",
          "cmd": "ALL",
          "qual": "true",
          "with_check": "true"
        }
      ],
      "indexes": [
        {
          "table_name": "socialUploads",
          "index_name": "socialUploads_pkey",
          "is_unique": true,
          "constraint_backed": true,
          "definition": "CREATE UNIQUE INDEX \"socialUploads_pkey\" ON circles_app.\"socialUploads\" USING btree (id)"
        },
        {
          "table_name": "socialUploads",
          "index_name": "social_uploads_storage_key_unique",
          "is_unique": true,
          "constraint_backed": true,
          "definition": "CREATE UNIQUE INDEX social_uploads_storage_key_unique ON circles_app.\"socialUploads\" USING btree (\"storageKey\")"
        },
        {
          "table_name": "socialUploads",
          "index_name": "social_uploads_user_idx",
          "is_unique": false,
          "constraint_backed": false,
          "definition": "CREATE INDEX social_uploads_user_idx ON circles_app.\"socialUploads\" USING btree (\"userId\")"
        }
      ]
    },
    {
      "table_schema": "circles_app",
      "table_name": "streams",
      "table_type": "BASE TABLE",
      "rls_enabled": true,
      "rls_forced": false,
      "columns": [
        {
          "name": "id",
          "type": "integer",
          "default": null,
          "identity": "BY DEFAULT",
          "nullable": "NO",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "hostId",
          "type": "integer",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "title",
          "type": "character varying",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "varchar",
          "udt_schema": "pg_catalog",
          "maxLength": 160
        },
        {
          "name": "circleId",
          "type": "integer",
          "default": null,
          "identity": null,
          "nullable": "YES",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "thumbnail",
          "type": "character varying",
          "default": "''::character varying",
          "identity": null,
          "nullable": "NO",
          "udt_name": "varchar",
          "udt_schema": "pg_catalog",
          "maxLength": 2048
        },
        {
          "name": "status",
          "type": "USER-DEFINED",
          "default": "'live'::circles_app.stream_status",
          "identity": null,
          "nullable": "NO",
          "udt_name": "stream_status",
          "udt_schema": "circles_app",
          "maxLength": null
        },
        {
          "name": "readyAt",
          "type": "timestamp with time zone",
          "default": null,
          "identity": null,
          "nullable": "YES",
          "udt_name": "timestamptz",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "lastHeartbeatAt",
          "type": "timestamp with time zone",
          "default": "now()",
          "identity": null,
          "nullable": "NO",
          "udt_name": "timestamptz",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "hostGeneration",
          "type": "integer",
          "default": "1",
          "identity": null,
          "nullable": "NO",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "createdAt",
          "type": "timestamp with time zone",
          "default": "now()",
          "identity": null,
          "nullable": "NO",
          "udt_name": "timestamptz",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "endedAt",
          "type": "timestamp with time zone",
          "default": null,
          "identity": null,
          "nullable": "YES",
          "udt_name": "timestamptz",
          "udt_schema": "pg_catalog",
          "maxLength": null
        }
      ],
      "constraints": [
        {
          "schema_name": "circles_app",
          "table_name": "streams",
          "constraint_name": "streams_pkey",
          "constraint_type": "p",
          "validated": true,
          "definition": "PRIMARY KEY (id)"
        }
      ],
      "policies": [
        {
          "schemaname": "circles_app",
          "tablename": "streams",
          "policyname": "runtime_streams_policy",
          "permissive": "PERMISSIVE",
          "roles": "{circles_app_runtime}",
          "cmd": "ALL",
          "qual": "true",
          "with_check": "true"
        }
      ],
      "indexes": [
        {
          "table_name": "streams",
          "index_name": "streams_pkey",
          "is_unique": true,
          "constraint_backed": true,
          "definition": "CREATE UNIQUE INDEX streams_pkey ON circles_app.streams USING btree (id)"
        }
      ]
    },
    {
      "table_schema": "circles_app",
      "table_name": "users",
      "table_type": "BASE TABLE",
      "rls_enabled": true,
      "rls_forced": false,
      "columns": [
        {
          "name": "id",
          "type": "integer",
          "default": null,
          "identity": "BY DEFAULT",
          "nullable": "NO",
          "udt_name": "int4",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "openId",
          "type": "character varying",
          "default": null,
          "identity": null,
          "nullable": "NO",
          "udt_name": "varchar",
          "udt_schema": "pg_catalog",
          "maxLength": 64
        },
        {
          "name": "name",
          "type": "text",
          "default": null,
          "identity": null,
          "nullable": "YES",
          "udt_name": "text",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "email",
          "type": "character varying",
          "default": null,
          "identity": null,
          "nullable": "YES",
          "udt_name": "varchar",
          "udt_schema": "pg_catalog",
          "maxLength": 320
        },
        {
          "name": "loginMethod",
          "type": "character varying",
          "default": null,
          "identity": null,
          "nullable": "YES",
          "udt_name": "varchar",
          "udt_schema": "pg_catalog",
          "maxLength": 64
        },
        {
          "name": "role",
          "type": "USER-DEFINED",
          "default": "'user'::circles_app.user_role",
          "identity": null,
          "nullable": "NO",
          "udt_name": "user_role",
          "udt_schema": "circles_app",
          "maxLength": null
        },
        {
          "name": "createdAt",
          "type": "timestamp with time zone",
          "default": "now()",
          "identity": null,
          "nullable": "NO",
          "udt_name": "timestamptz",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "updatedAt",
          "type": "timestamp with time zone",
          "default": "now()",
          "identity": null,
          "nullable": "NO",
          "udt_name": "timestamptz",
          "udt_schema": "pg_catalog",
          "maxLength": null
        },
        {
          "name": "lastSignedIn",
          "type": "timestamp with time zone",
          "default": "now()",
          "identity": null,
          "nullable": "NO",
          "udt_name": "timestamptz",
          "udt_schema": "pg_catalog",
          "maxLength": null
        }
      ],
      "constraints": [
        {
          "schema_name": "circles_app",
          "table_name": "users",
          "constraint_name": "users_openId_key",
          "constraint_type": "u",
          "validated": true,
          "definition": "UNIQUE (\"openId\")"
        },
        {
          "schema_name": "circles_app",
          "table_name": "users",
          "constraint_name": "users_pkey",
          "constraint_type": "p",
          "validated": true,
          "definition": "PRIMARY KEY (id)"
        }
      ],
      "policies": [
        {
          "schemaname": "circles_app",
          "tablename": "users",
          "policyname": "runtime_users_policy",
          "permissive": "PERMISSIVE",
          "roles": "{circles_app_runtime}",
          "cmd": "ALL",
          "qual": "true",
          "with_check": "true"
        }
      ],
      "indexes": [
        {
          "table_name": "users",
          "index_name": "users_openId_key",
          "is_unique": true,
          "constraint_backed": true,
          "definition": "CREATE UNIQUE INDEX \"users_openId_key\" ON circles_app.users USING btree (\"openId\")"
        },
        {
          "table_name": "users",
          "index_name": "users_pkey",
          "is_unique": true,
          "constraint_backed": true,
          "definition": "CREATE UNIQUE INDEX users_pkey ON circles_app.users USING btree (id)"
        }
      ]
    }
  ],
  "enums": [
    {
      "schema_name": "circles_app",
      "type_name": "circle_privacy",
      "values": [
        "public",
        "private"
      ]
    },
    {
      "schema_name": "circles_app",
      "type_name": "conversation_kind",
      "values": [
        "direct",
        "circle"
      ]
    },
    {
      "schema_name": "circles_app",
      "type_name": "live_signal_kind",
      "values": [
        "join",
        "offer",
        "answer",
        "ice",
        "leave"
      ]
    },
    {
      "schema_name": "circles_app",
      "type_name": "media_type",
      "values": [
        "text",
        "photo",
        "video"
      ]
    },
    {
      "schema_name": "circles_app",
      "type_name": "membership_role",
      "values": [
        "owner",
        "moderator",
        "member",
        "pending"
      ]
    },
    {
      "schema_name": "circles_app",
      "type_name": "reaction_type",
      "values": [
        "like"
      ]
    },
    {
      "schema_name": "circles_app",
      "type_name": "stream_status",
      "values": [
        "live",
        "ended"
      ]
    },
    {
      "schema_name": "circles_app",
      "type_name": "user_role",
      "values": [
        "user",
        "admin"
      ]
    }
  ]
} as const;
