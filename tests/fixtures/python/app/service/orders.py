from app.db.session import engine
from . import pricing


def all(*_):
    return engine, pricing
