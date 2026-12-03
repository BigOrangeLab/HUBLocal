#!/usr/bin/env bash
# Render oracle/cases.json with real Jinjava (in Docker) and write oracle/jinjava-results.json.
set -euo pipefail
cd "$(dirname "$0")"
docker run --rm \
  -v "$PWD":/oracle -w /oracle \
  -v hublocal-m2:/root/.m2 \
  maven:3.9-eclipse-temurin-21 \
  mvn -q compile exec:java -Dexec.args="cases.json" > jinjava-results.json
echo "Wrote $(pwd)/jinjava-results.json"
