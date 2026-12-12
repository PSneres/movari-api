CREATE TABLE companies (
  id INTEGER GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME seq_companies_id
  ),
  owner_id INTEGER NOT NULL,
  name VARCHAR(255) NOT NULL,
  max_members SMALLINT NOT NULL DEFAULT 10,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),

  CONSTRAINT pk_companies PRIMARY KEY (id),
  CONSTRAINT fk_companies_owner_id FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT ck_companies_name_not_empty CHECK (LENGTH(TRIM(name)) > 0),
  CONSTRAINT ck_companies_max_members CHECK (max_members >= 0)
);

CREATE INDEX ix_companies_owner_id ON companies(owner_id);
