from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_prefix="COMMIT_AUDITOR_",
        extra="ignore",
    )

    app_name: str = "Commit Auditor API"
    version: str = "1.0.0"

    cors_origins: list[str] = [
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    ]

    allow_local_repos: bool = False
    task_ttl_seconds: int = 3600
    max_commits: int | None = None
    github_token: str | None = None

    # Speed / API efficiency defaults
    default_commit_cap: int = 100
    max_concurrent_repos: int = 6
    github_cache_ttl_seconds: int = 300
    repo_result_cache_ttl_seconds: int = 300
    max_profile_repos: int = 10


@lru_cache
def get_settings() -> Settings:
    return Settings()