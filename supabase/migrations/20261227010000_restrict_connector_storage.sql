-- Aplicar después de 20261222000000_create_user_connectors.sql.
-- El backend usa service_role y acota cada consulta al usuario autenticado.
-- Las políticas RLS por sí solas no impiden al propietario alterar metadatos
-- fuera del flujo de validación y autorización de las rutas de conectores.
begin;
revoke all privileges on table public.user_connectors from public, anon, authenticated;
grant select, insert, update, delete on table public.user_connectors to service_role;
revoke all privileges on table public.connector_audit_logs from public, anon, authenticated;
grant select, insert on table public.connector_audit_logs to service_role;
commit;
