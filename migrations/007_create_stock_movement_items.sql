CREATE TABLE stock_movement_items (
  id INTEGER GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME seq_stock_movement_items_id
  ),
  company_id INTEGER NOT NULL,
  stock_movement_id INTEGER NOT NULL,
  product_id INTEGER NOT NULL,
  product_name VARCHAR(255) NOT NULL,
  operation VARCHAR(5) NOT NULL,
  quantity INTEGER NOT NULL,
  previous_stock INTEGER NOT NULL,
  new_stock INTEGER NOT NULL,

  CONSTRAINT pk_stock_movement_items PRIMARY KEY (id),
  CONSTRAINT fk_stock_movement_items_stock_movement_id FOREIGN KEY (company_id, stock_movement_id) REFERENCES stock_movements (company_id, id) ON DELETE CASCADE,
  CONSTRAINT fk_stock_movement_items_product_id FOREIGN KEY (company_id, product_id) REFERENCES products (company_id, id) ON DELETE NO ACTION,
  CONSTRAINT uq_stock_movement_items_stock_movement_id_product_id_operation UNIQUE (stock_movement_id, product_id, operation),
  CONSTRAINT ck_stock_movement_items_product_name_not_empty CHECK (LENGTH(TRIM(product_name)) > 0),
  CONSTRAINT ck_stock_movement_items_operation CHECK (operation IN ('ENTRY', 'EXIT')),
  CONSTRAINT ck_stock_movement_items_quantity CHECK (quantity > 0),
  CONSTRAINT ck_stock_movement_items_previous_stock CHECK (previous_stock >= 0),
  CONSTRAINT ck_stock_movement_items_new_stock CHECK (new_stock >= 0),
  CONSTRAINT ck_stock_movement_items_stock_balance CHECK (
    (operation = 'ENTRY' AND (new_stock - previous_stock) = quantity)
    OR
    (operation = 'EXIT' AND (previous_stock - new_stock) = quantity)
  )
);

CREATE INDEX ix_stock_movement_items_company_id_product_id ON stock_movement_items (company_id, product_id);