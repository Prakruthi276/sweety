-- Enable pgvector extension for RAG pipeline embeddings
CREATE EXTENSION IF NOT EXISTS vector;

-- Set default timezone to Asia/Kolkata so DBeaver connections work
-- (Windows DBeaver sends "Asia/Calcutta" which newer Postgres rejects)
ALTER DATABASE sweety SET timezone TO 'Asia/Kolkata';
