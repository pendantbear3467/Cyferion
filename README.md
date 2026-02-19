# Cyferion

## Documentation

This README provides setup and deployment instructions for the Cyferion project, a Docker Compose-based stack that integrates multiple services including a reverse proxy, tunneling solution, database, monitoring stack, and a web application.

**Key Sections:**

- **Quick Start**: Environment configuration and stack initialization
- **React + Vite Frontend**: Development setup and migration notes for the frontend application
- **Legacy Site Cleanup**: Instructions for transitioning from static site to React frontend
- **Cloudflare Tunnel**: Optional containerized tunnel setup using Docker Compose profiles
- **Secrets Management**: Best practices for handling environment variables and sensitive data

**Main Technologies**: Docker Compose, Traefik, Cloudflare Tunnel, PostgreSQL, Prometheus, Grafana, React, Vite, Nginx

## Features

### Authentication & Security
- **Google Authentication**: Seamless OAuth 2.0 integration for secure user login
- **Microsoft Authentication**: Enterprise-grade identity management via Azure AD
- **Discord 2FA**: Two-factor authentication using Discord for enhanced account protection
- **Security Best Practices**: Industry-standard encryption and secure session management

### Core Services

#### Chat Room
Real-time messaging platform with:
- Persistent message storage in PostgreSQL
- WebSocket-based instant communication
- User presence tracking and status indicators
- Channel-based conversation organization

#### Cloud Infrastructure
- **Azure Storage**: Scalable blob storage for user-generated content
- **Docker Containerization**: Microservices architecture for isolated, deployable components
- **Cloudflare Network**: DDoS protection, global CDN, and DNS management

### Monitoring & Operations
- **Prometheus**: Metrics collection and time-series data storage
- **Grafana**: Real-time dashboards and performance visualization
- **Traefik**: Dynamic reverse proxy with automatic SSL/TLS certificates

### Frontend Stack
- **React + Vite**: Modern, fast development experience with optimized production builds
- **Hot Module Replacement**: Instant feedback during development

## Architecture Overview

Cyferion utilizes a containerized microservices approach via Docker Compose, enabling:
- Independent service scaling and updates
- Network isolation between components
- Automated health monitoring and recovery
- Cloudflare Tunnel for secure external access without port exposure

## Getting Started

See [Quick Start Guide](#quick-start) below for setup instructions.

## Security Notices

⚠️ **Configuration**: Never commit sensitive credentials. Use environment configuration files excluded from version control. Always rotate secrets regularly and follow principle of least privilege for service accounts.
