# Optional: the app also runs directly on a Sprite with `node server.js` (Node is preinstalled).
FROM node:22-alpine
WORKDIR /app
COPY . .
ENV PORT=8080 DATA_DIR=/data
VOLUME /data
EXPOSE 8080
CMD ["node", "server.js"]
