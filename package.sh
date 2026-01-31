#!/bin/bash
# Package the extension for distribution

# Get version from manifest.json
VERSION=$(grep '"version"' manifest.json | cut -d'"' -f4)
FILENAME="documentation-recorder-v${VERSION}.zip"

echo "📦 Packaging Documentation Recorder Extension..."
echo "Version: ${VERSION}"
echo ""

# Remove old package if exists
if [ -f "${FILENAME}" ]; then
  echo "Removing old package..."
  rm "${FILENAME}"
fi

# Create zip file, excluding unnecessary files
echo "Creating package..."
zip -r "${FILENAME}" . \
  -x "*.git*" \
  -x "*.DS_Store" \
  -x "Thumbs.db" \
  -x "node_modules/*" \
  -x "*.log" \
  -x "*.md" \
  -x "package.sh" \
  -x ".gitignore" \
  -x "DEPLOYMENT.md" \
  -x "*.crx" \
  -x "*.pem" \
  > /dev/null 2>&1

if [ $? -eq 0 ]; then
  echo "✅ Package created successfully!"
  echo "📁 File: ${FILENAME}"
  echo "📊 Size: $(du -h ${FILENAME} | cut -f1)"
  echo ""
  echo "Next steps:"
  echo "1. Upload ${FILENAME} to GitHub Releases or your distribution method"
  echo "2. Share installation instructions with users"
else
  echo "❌ Error creating package"
  exit 1
fi
