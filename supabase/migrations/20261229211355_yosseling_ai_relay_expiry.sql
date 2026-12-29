create extension if not exists pg_cron with schema pg_catalog;
grant usage on schema cron to postgres;
grant all privileges on all tables in schema cron to postgres;
select cron.schedule('yosseling-ai-relay-expire','* * * * *',$cmd$delete from public.yosseling_ai_relay_jobs where expires_at <= now()$cmd$);