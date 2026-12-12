CREATE TABLE stock_movements (
  id INTEGER GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME seq_stock_movements_id
  ),
  company_id INTEGER NOT NULL,
  author_name VARCHAR(255) NOT NULL,
  original_movement_id INTEGER DEFAULT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),

  CONSTRAINT pk_stock_movements PRIMARY KEY (id),
  CONSTRAINT fk_stock_movements_company_id FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE,
  CONSTRAINT fk_stock_movements_original_movement_id FOREIGN KEY (company_id, original_movement_id) REFERENCES stock_movements(company_id, id) ON DELETE NO ACTION,
  CONSTRAINT uq_stock_movements_original_movement_id UNIQUE (original_movement_id),
  CONSTRAINT uq_stock_movements_company_id_id UNIQUE (company_id, id),
  CONSTRAINT ck_stock_movements_author_name_not_empty CHECK (LENGTH(TRIM(author_name)) > 0),
  CONSTRAINT ck_stock_movements_original_movement_not_self CHECK (original_movement_id IS NULL OR original_movement_id <> id)
);

CREATE INDEX ix_stock_movements_company_id_created_at ON stock_movements (company_id, created_at, id);