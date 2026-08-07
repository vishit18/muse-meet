#!/bin/bash
# Keep the meeting-service alive — restart if it dies.
# This is a watchdog wrapper since the sandbox sometimes sends signals to background processes.

cd /home/z/my-project/mini-services/meeting-service

while true; do
  echo "[$(date '+%H:%M:%S')] Starting meeting-service…"
  bun run dev
  EXIT_CODE=$?
  echo "[$(date '+%H:%M:%S')] meeting-service exited with code $EXIT_CODE. Restarting in 2s…"
  sleep 2
done
