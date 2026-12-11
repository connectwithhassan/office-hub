FROM node:20-slim
WORKDIR /app
COPY package*.json ./
RUN npm install --production
COPY . .
RUN mkdir -p /app/data /app/uploads
EXPOSE 4000
CMD ["npm", "start"]
