"""Enrutador agregador de la API REST v1 (`/api/v1`)."""

from __future__ import annotations

from fastapi import APIRouter

from app.api.v1 import auth, exports, health, inspections, layers, projects, users

api_router = APIRouter()
api_router.include_router(health.router)
api_router.include_router(auth.router)
api_router.include_router(users.router)
api_router.include_router(projects.router)
api_router.include_router(layers.router)
api_router.include_router(inspections.router)
api_router.include_router(exports.router)
