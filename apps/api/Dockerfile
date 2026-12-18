FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json* ./
COPY apps/api/package.json apps/api/
COPY packages packages
RUN npm install --omit=dev --workspace=@roadmate/api --include-workspace-root || npm install --omit=dev
COPY apps/api apps/api
ENV NODE_ENV=production
EXPOSE 8787
CMD ["npm", "run", "start", "-w", "@roadmate/api"]
