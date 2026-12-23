FROM node:20-alpine
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY server.js config.example.json wits0-map.default.json witsml-mnemonics.default.json ./
COPY mocks ./mocks
RUN addgroup -S roplog && adduser -S roplog -G roplog
USER roplog
EXPOSE 8089
HEALTHCHECK --interval=15s --timeout=3s CMD wget -qO- http://127.0.0.1:8089/health || exit 1
CMD ["node", "server.js"]
