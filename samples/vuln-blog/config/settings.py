"""Application settings. Values are overridden by environment in production."""
import os

# TODO: move to env vars before prod rollout
AWS_ACCESS_KEY_ID = "[REDACTED:aws_access_key]"
AWS_SECRET_ACCESS_KEY = "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY"
STRIPE_API_KEY = "sk_live_51H8xQkYt2cExamp"
DATABASE_URL = "postgres://blogadmin:S3cretPass@db.internal:5432/blogdb"
JWT_SECRET = "super-secret-jwt-key-please-rotate"
SLACK_WEBHOOK_URL = "https://hooks.slack.com/services/T000000/B000000/XXXXXXXXXXXXXXXXXXXXXXXX"

DEBUG = True
ALLOWED_HOSTS = ["*"]
