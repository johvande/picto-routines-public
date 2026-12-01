-- Opt-in consent records (S-21) are append-only in the database itself, not only in the app.
-- 0004 refuses updates. This adds:
-- (a) Deletes only during an account deletion: a row may be deleted only while the
--     transaction-local setting picto.purge_account names its account. deleteAccountAuthData
--     sets it with set_config(..., true) before deleting, and the BEFORE DELETE trigger on
--     auth_user sets it too, so the ON DELETE CASCADE from deleting the user row works. A
--     statement that deletes several users at once is refused for all but the last of them
--     (fail closed): delete one account per statement.
-- (b) TRUNCATE is always refused.
-- (c) The time of a record is the server's (clock_timestamp()), never a client value.
-- The app role owns these tables today, so it could still drop the triggers; a separate
-- owner role is open question S21 (docs/open-questions.md).

CREATE FUNCTION account_opt_ins_refuse_delete() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('picto.purge_account', true) IS DISTINCT FROM OLD.account_id THEN
    RAISE EXCEPTION 'account_opt_ins is append-only: rows go only with their account';
  END IF;
  RETURN OLD;
END;
$$;

CREATE TRIGGER account_opt_ins_delete_only_with_account
  BEFORE DELETE ON account_opt_ins
  FOR EACH ROW EXECUTE FUNCTION account_opt_ins_refuse_delete();

CREATE FUNCTION account_opt_ins_refuse_truncate() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'account_opt_ins is append-only: TRUNCATE is refused';
END;
$$;

CREATE TRIGGER account_opt_ins_no_truncate
  BEFORE TRUNCATE ON account_opt_ins
  FOR EACH STATEMENT EXECUTE FUNCTION account_opt_ins_refuse_truncate();

CREATE FUNCTION account_opt_ins_server_time() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  NEW.recorded_at := clock_timestamp();
  RETURN NEW;
END;
$$;

CREATE TRIGGER account_opt_ins_recorded_at
  BEFORE INSERT ON account_opt_ins
  FOR EACH ROW EXECUTE FUNCTION account_opt_ins_server_time();

CREATE FUNCTION auth_user_mark_opt_in_purge() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('picto.purge_account', OLD.id, true);
  RETURN OLD;
END;
$$;

CREATE TRIGGER auth_user_opt_in_purge
  BEFORE DELETE ON auth_user
  FOR EACH ROW EXECUTE FUNCTION auth_user_mark_opt_in_purge();
