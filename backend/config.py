"""Environment settings shared by startup and consumers."""
import os


def is_production():
    return os.getenv("DINEHUB_ENV", "").strip().lower() == "production"


def read_secret(name, development_value):
    value = os.getenv(name)
    if is_production() and (not value or not value.strip() or value.strip() == development_value):
        raise RuntimeError(f"{name} must be set to a non-development value in production.")
    return value or development_value
