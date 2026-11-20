-- The suppliers screen reads the owner's own declarations; migration 004 forgot this one table in the select list.
-- Row security (forced, by company) still limits what is visible. The app login still has no write rights.
grant select on core.interest_declarations to oasward_app;
