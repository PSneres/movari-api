CREATE TABLE company_members (
  id INTEGER GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME seq_company_members_id
  ),
  company_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  status VARCHAR(8) NOT NULL DEFAULT 'PENDING',
  invited_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  expires_at TIMESTAMPTZ,
  joined_at TIMESTAMPTZ DEFAULT NULL,

  CONSTRAINT pk_company_members PRIMARY KEY (id),
  CONSTRAINT fk_company_members_company_id FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE,
  CONSTRAINT fk_company_members_user_id FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT uq_company_members_company_id_user_id UNIQUE (company_id, user_id),
  CONSTRAINT ck_company_members_status CHECK (status IN ('PENDING', 'ACCEPTED')),
  CONSTRAINT ck_company_members_status_dates CHECK (
    (
      status = 'PENDING'
      AND expires_at IS NOT NULL
      AND expires_at > invited_at
      AND joined_at IS NULL
    )
    OR
    (
      status = 'ACCEPTED'
      AND joined_at IS NOT NULL
      AND joined_at >= invited_at
      AND expires_at IS NULL
    )
  )
);

CREATE INDEX ix_company_members_user_id ON company_members(user_id);
