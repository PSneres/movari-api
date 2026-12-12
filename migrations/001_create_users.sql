CREATE TABLE users (
  id INTEGER GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME seq_users_id
  ),
  name VARCHAR(255) NOT NULL,
  email VARCHAR(255) NOT NULL,
  password_hash TEXT NOT NULL,
  max_companies SMALLINT NOT NULL DEFAULT 3,
  email_verified_at TIMESTAMPTZ DEFAULT NULL,
  password_changed_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),

  CONSTRAINT pk_users PRIMARY KEY (id),
  CONSTRAINT ck_users_name_not_empty CHECK (LENGTH(TRIM(name)) > 0),
  CONSTRAINT uq_users_email UNIQUE (email),
  CONSTRAINT ck_users_max_companies CHECK (max_companies >= 0)
);
