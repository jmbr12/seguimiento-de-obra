"""Endpoints de administración de usuarios (exclusivo para rol `admin`)."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import require_admin
from app.core.security import hash_password
from app.db.models import User
from app.db.session import get_db
from app.schemas.user import UserCreate, UserRead, UserUpdate
from app.services.audit_service import record_audit_log

router = APIRouter(prefix="/users", tags=["Usuarios"])


@router.get("", response_model=list[UserRead])
def list_users(
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
) -> list[UserRead]:
    """Lista todos los usuarios ordenados alfabéticamente."""
    users = db.scalars(select(User).order_by(User.full_name.asc(), User.email.asc())).all()
    return [UserRead.model_validate(u) for u in users]


@router.post("", response_model=UserRead, status_code=status.HTTP_201_CREATED)
def create_user(
    payload: UserCreate,
    db: Session = Depends(get_db),
    admin_user: User = Depends(require_admin),
) -> UserRead:
    """Da de alta un nuevo usuario con contraseña cifrada mediante Argon2id."""
    email_norm = payload.email.strip().lower()
    existing = db.scalar(select(User).where(User.email == email_norm))
    if existing is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Ya existe un usuario registrado con el correo '{email_norm}'.",
        )

    user = User(
        email=email_norm,
        full_name=payload.full_name.strip(),
        password_hash=hash_password(payload.password),
        role=payload.role,
        is_active=payload.is_active,
    )
    db.add(user)
    db.flush()
    record_audit_log(
        db=db,
        entity_type="user",
        entity_id=user.id,
        action="create",
        user_id=admin_user.id,
        changes={"email": user.email, "role": user.role.value, "is_active": user.is_active},
    )
    db.commit()
    db.refresh(user)
    return UserRead.model_validate(user)


@router.patch("/{user_id}", response_model=UserRead)
def update_user(
    user_id: uuid.UUID,
    payload: UserUpdate,
    db: Session = Depends(get_db),
    admin_user: User = Depends(require_admin),
) -> UserRead:
    """Actualiza nombre, rol, estado o contraseña de un usuario."""
    user = db.get(User, user_id)
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Usuario no encontrado.",
        )

    changes: dict[str, object] = {}
    if payload.full_name is not None and payload.full_name.strip() != user.full_name:
        changes["full_name"] = {"before": user.full_name, "after": payload.full_name.strip()}
        user.full_name = payload.full_name.strip()

    if payload.role is not None and payload.role != user.role:
        if user.id == admin_user.id and payload.role != admin_user.role:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="No puede degradar su propio rol de administrador.",
            )
        changes["role"] = {"before": user.role.value, "after": payload.role.value}
        user.role = payload.role

    if payload.is_active is not None and payload.is_active != user.is_active:
        if user.id == admin_user.id and not payload.is_active:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="No puede desactivar su propia cuenta de administrador.",
            )
        changes["is_active"] = {"before": user.is_active, "after": payload.is_active}
        user.is_active = payload.is_active

    if payload.password is not None:
        user.password_hash = hash_password(payload.password)
        changes["password_updated"] = True

    if changes:
        record_audit_log(
            db=db,
            entity_type="user",
            entity_id=user.id,
            action="update",
            user_id=admin_user.id,
            changes=changes,
        )
        db.commit()
        db.refresh(user)

    return UserRead.model_validate(user)
