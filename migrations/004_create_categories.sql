CREATE TABLE categories (
  id INTEGER GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME seq_categories_id
  ),
  company_id INTEGER NOT NULL,
  name VARCHAR(255) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),

  CONSTRAINT pk_categories PRIMARY KEY(id),
  CONSTRAINT fk_categories_company_id FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE,
  CONSTRAINT ck_categories_name_not_empty CHECK (LENGTH(TRIM(name)) > 0),
  CONSTRAINT uq_categories_company_id_id UNIQUE (company_id, id),
  CONSTRAINT ck_categories_name_characters CHECK (name ~ '^[A-Za-zÀ-ÖØ-öø-ÿ0-9 ,.-]+$')
);

CREATE UNIQUE INDEX ux_categories_company_id_name ON categories (company_id, lower(btrim(name)));
