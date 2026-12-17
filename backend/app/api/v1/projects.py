"""Endpoints de proyectos y frentes de obra."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import get_current_user, require_admin, require_manager
from app.db.models import Front, Project, User, UserRole
from app.db.session import get_db
from app.schemas.project import FrontCreate, FrontRead, FrontUpdate, ProjectCreate, ProjectRead
from app.services.audit_service import record_audit_log
from app.services.geo_service import make_point_geom, slugify_code

router = APIRouter(prefix="/projects", tags=["Proyectos y Frentes"])


@router.get("", response_model=list[ProjectRead])
def list_projects(
    include_inactive: bool = Query(default=False),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> list[ProjectRead]:
    """Lista los proyectos disponibles para el usuario autenticado."""
    stmt = select(Project).order_by(Project.name.asc())
    if not (include_inactive and current_user.role == UserRole.ADMIN):
        stmt = stmt.where(Project.is_active.is_(True))
    projects = db.scalars(stmt).all()
    return [ProjectRead.from_orm_project(p) for p in projects]


@router.post("", response_model=ProjectRead, status_code=status.HTTP_201_CREATED)
def create_project(
    payload: ProjectCreate,
    db: Session = Depends(get_db),
    admin_user: User = Depends(require_admin),
) -> ProjectRead:
    """Crea un nuevo proyecto con configuración CRS y centro por defecto."""
    code_norm = payload.code.strip().upper()
    slug_norm = slugify_code(payload.slug or payload.name)

    existing = db.scalar(
        select(Project).where((Project.code == code_norm) | (Project.slug == slug_norm))
    )
    if existing is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Ya existe un proyecto con el mismo código o slug.",
        )

    is_pg = db.bind is not None and db.bind.dialect.name == "postgresql"
    default_center = None
    if payload.default_center_lon is not None and payload.default_center_lat is not None:
        default_center = make_point_geom(
            payload.default_center_lon,
            payload.default_center_lat,
            srid=4326,
            use_wkt_element=is_pg,
        )

    project = Project(
        code=code_norm,
        slug=slug_norm,
        name=payload.name.strip(),
        projected_srid=payload.projected_srid,
        default_center=default_center,
        default_zoom=payload.default_zoom,
        is_active=payload.is_active,
    )
    db.add(project)
    db.flush()
    record_audit_log(
        db=db,
        entity_type="project",
        entity_id=project.id,
        action="create",
        user_id=admin_user.id,
        changes={"code": project.code, "slug": project.slug, "name": project.name},
    )
    db.commit()
    db.refresh(project)
    return ProjectRead.from_orm_project(project)


@router.get("/{project_id}/fronts", response_model=list[FrontRead])
def list_fronts(
    project_id: uuid.UUID,
    include_inactive: bool = Query(default=False),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> list[FrontRead]:
    """Devuelve los frentes de trabajo pertenecientes a un proyecto."""
    project = db.get(Project, project_id)
    if project is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Proyecto no encontrado.",
        )

    stmt = (
        select(Front)
        .where(Front.project_id == project_id)
        .order_by(Front.sort_order.asc(), Front.code.asc())
    )
    if not (
        include_inactive and current_user.role in {UserRole.JEFE_UNIDAD, UserRole.ADMIN}
    ):
        stmt = stmt.where(Front.is_active.is_(True))

    fronts = db.scalars(stmt).all()
    return [FrontRead.model_validate(f) for f in fronts]


@router.post(
    "/{project_id}/fronts",
    response_model=FrontRead,
    status_code=status.HTTP_201_CREATED,
)
def create_front(
    project_id: uuid.UUID,
    payload: FrontCreate,
    db: Session = Depends(get_db),
    manager_user: User = Depends(require_manager),
) -> FrontRead:
    """Crea un nuevo frente o tramo dentro del proyecto indicado."""
    project = db.get(Project, project_id)
    if project is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Proyecto no encontrado.",
        )

    code_norm = payload.code.strip().upper()
    slug_norm = slugify_code(payload.slug or payload.name)

    duplicate = db.scalar(
        select(Front).where(
            Front.project_id == project_id,
            (Front.code == code_norm) | (Front.slug == slug_norm),
        )
    )
    if duplicate is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Ya existe un frente con el mismo código o slug en este proyecto.",
        )

    front = Front(
        project_id=project_id,
        code=code_norm,
        slug=slug_norm,
        name=payload.name.strip(),
        sort_order=payload.sort_order,
        is_active=payload.is_active,
    )
    db.add(front)
    db.flush()
    record_audit_log(
        db=db,
        entity_type="front",
        entity_id=front.id,
        action="create",
        user_id=manager_user.id,
        changes={"project_id": project_id, "code": front.code, "name": front.name},
    )
    db.commit()
    db.refresh(front)
    return FrontRead.model_validate(front)


@router.patch("/{project_id}/fronts/{front_id}", response_model=FrontRead)
def update_front(
    project_id: uuid.UUID,
    front_id: uuid.UUID,
    payload: FrontUpdate,
    db: Session = Depends(get_db),
    manager_user: User = Depends(require_manager),
) -> FrontRead:
    """Actualiza metadatos u ordenación de un frente existente."""
    front = db.scalar(
        select(Front).where(Front.id == front_id, Front.project_id == project_id)
    )
    if front is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Frente no encontrado en el proyecto especificado.",
        )

    changes: dict[str, object] = {}

    if payload.code is not None:
        new_code = payload.code.strip().upper()
        if new_code != front.code:
            exists = db.scalar(
                select(Front).where(
                    Front.project_id == project_id,
                    Front.code == new_code,
                    Front.id != front.id,
                )
            )
            if exists is not None:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=f"Ya existe otro frente con el código '{new_code}'.",
                )
            changes["code"] = {"before": front.code, "after": new_code}
            front.code = new_code

    if payload.slug is not None:
        new_slug = slugify_code(payload.slug)
        if new_slug != front.slug:
            exists = db.scalar(
                select(Front).where(
                    Front.project_id == project_id,
                    Front.slug == new_slug,
                    Front.id != front.id,
                )
            )
            if exists is not None:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=f"Ya existe otro frente con el slug '{new_slug}'.",
                )
            changes["slug"] = {"before": front.slug, "after": new_slug}
            front.slug = new_slug

    if payload.name is not None and payload.name.strip() != front.name:
        changes["name"] = {"before": front.name, "after": payload.name.strip()}
        front.name = payload.name.strip()

    if payload.sort_order is not None and payload.sort_order != front.sort_order:
        changes["sort_order"] = {"before": front.sort_order, "after": payload.sort_order}
        front.sort_order = payload.sort_order

    if payload.is_active is not None and payload.is_active != front.is_active:
        changes["is_active"] = {"before": front.is_active, "after": payload.is_active}
        front.is_active = payload.is_active

    if changes:
        record_audit_log(
            db=db,
            entity_type="front",
            entity_id=front.id,
            action="update",
            user_id=manager_user.id,
            changes=changes,
        )
        db.commit()
        db.refresh(front)

    return FrontRead.model_validate(front)
