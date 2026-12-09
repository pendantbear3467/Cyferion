# syntax=docker/dockerfile:1@sha256:572cebbc2b15e6f84c077742952674889cb63cd5e9b80abdffcbe587b6f19183
# Build from repository root; only static output enters the runtime image.
FROM node:22-alpine@sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a AS frontend-build
WORKDIR /build
COPY Cyferion.tech/services/frontend-react/package.json Cyferion.tech/services/frontend-react/package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY Cyferion.tech/services/frontend-react/ ./
RUN npm run build \
    && find out -type d -exec chmod 755 {} + \
    && find out -type f -exec chmod 644 {} +

FROM nginx:stable-alpine@sha256:901e593c95dc85f5a729f5765516321366ef4ac401821431d408897e95287d0a
COPY --chmod=644 nginx/nginx.conf /etc/nginx/nginx.conf
COPY --chmod=644 nginx/default.conf /etc/nginx/conf.d/default.conf
COPY --chmod=644 nginx/security-headers.conf /etc/nginx/security-headers.conf
COPY --from=frontend-build /build/out/ /usr/share/nginx/html/
USER nginx
EXPOSE 8080
ENTRYPOINT ["nginx"]
CMD ["-g", "daemon off;"]
