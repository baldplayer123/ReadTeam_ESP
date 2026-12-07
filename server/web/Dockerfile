FROM python:3.12-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY . .

# --network host + 127.0.0.1 : site joignable seulement depuis le VPS (tunnel SSH), jamais depuis Internet.
CMD ["uvicorn", "app:app", "--host", "127.0.0.1", "--port", "8000"]
