from functools import lru_cache
from pydantic_settings import BaseSettings, SettingsConfigDict

class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8")

    aws_default_region: str = "us-east-1"
    aws_access_key_id: str = ""
    aws_secret_access_key: str = ""
    s3_bucket_name: str = ""
    s3_bucket_region: str = ""
    database_url: str = ""
    bedrock_embed_model: str = "amazon.titan-embed-text-v2:0"
    bedrock_chat_model: str = "us.amazon.ergo-1.0"
    embed_dimension: int = 1024
    max_upload_bytes:int=10485760
    pinecone_api_key: str = ""
    pinecone_index_name: str = "rag-pov-26-index"
    pinecone_cloud: str = "aws"
    pinecone_region: str = "us-east-1"
    pinecone_ready_timeout: int = 180
    min_relevance: float = 0.25
    hitl_enabled: bool = True
    memory_turns: int = 6
    rius_api_key: str = ""
    rius_service_name: str = ""
    rius_disabled: bool = False
    rius_capture_content: bool = False

@lru_cache()
def get_settings() -> Settings:
    return Settings()
