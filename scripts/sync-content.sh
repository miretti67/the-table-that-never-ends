#!/bin/sh
# Copy pinecone's culture sheets into ./content (read-only source, never edited).
SRC="${1:-/workspace/hacksgiving}"
mkdir -p "$(dirname "$0")/../content"
cp "$SRC"/*.json "$(dirname "$0")/../content/"
echo "synced $(ls "$SRC"/*.json | wc -l) files from $SRC"
