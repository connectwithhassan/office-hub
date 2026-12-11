#!/usr/bin/env bash
set -e
echo "==================================================="
echo "  OfficeHub v2 - Installing & Starting Servers"
echo "==================================================="

if [ ! -d "backend/node_modules" ]; then
  (cd backend && npm install)
fi

if [ ! -d "frontend/node_modules" ]; then
  (cd frontend && npm install)
fi

trap 'kill 0' EXIT
(cd backend && npm start) &
(cd frontend && npm run dev) &
wait
