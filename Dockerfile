# GestiStock — image de production minimale
FROM node:20-alpine

WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
# Les données (db.json, sauvegardes) vivent dans /data : montez un volume ici
ENV GESTISTOCK_DATA_DIR=/data

COPY package*.json ./
RUN npm ci --omit=dev || npm install --omit=dev

COPY server ./server
COPY public ./public

RUN mkdir -p /data
VOLUME ["/data"]
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server/index.js"]
