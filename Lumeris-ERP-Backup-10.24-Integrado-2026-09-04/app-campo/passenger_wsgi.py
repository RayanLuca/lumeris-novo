# Entrada para o servidor (cPanel/CyberPanel "Setup Python App", Passenger, gunicorn: "passenger_wsgi:application").
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from campo import application  # noqa: E402,F401
