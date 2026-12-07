from ..service import orders
from app.db.session import engine
import requests


def list_orders():
    return orders.all(engine, requests)
