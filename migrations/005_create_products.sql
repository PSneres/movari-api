CREATE TABLE products (
  id INTEGER GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME seq_products_id
  ),
  company_id INTEGER NOT NULL,
  category_id INTEGER DEFAULT NULL,
  name VARCHAR(255) NOT NULL,
  current_stock INTEGER NOT NULL,
  minimum_stock INTEGER NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  deleted_at TIMESTAMPTZ DEFAULT NULL,
  restored_at TIMESTAMPTZ DEFAULT NULL,

  CONSTRAINT pk_products PRIMARY KEY (id),
  CONSTRAINT fk_products_company_id FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE,
  CONSTRAINT fk_products_category_id FOREIGN KEY (company_id, category_id) REFERENCES categories(company_id, id) ON DELETE SET NULL (category_id),
  CONSTRAINT ck_products_name_not_empty CHECK (LENGTH(TRIM(name)) > 0),
  CONSTRAINT ck_products_current_stock CHECK (current_stock >= 0),
  CONSTRAINT ck_products_minimum_stock CHECK (minimum_stock >= 0),
  CONSTRAINT uq_products_company_id_id UNIQUE (company_id, id),
  CONSTRAINT ck_products_name_characters CHECK (name ~ '^[A-Za-zÀ-ÖØ-öø-ÿ0-9 ,.-]+$')
);

CREATE UNIQUE INDEX ux_products_company_id_name ON products (company_id, lower(btrim(name)));
CREATE INDEX ix_products_company_id_category_id ON products (company_id, category_id);
