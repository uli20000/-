-- 2026-12-11 加：「原店到原店」＝餐廳補送，一律 30 分；申請餐廳自動設為該店。
-- 只放寬限制、新增函式；原本的 t995_transfer_add／list2／set_req 不動（正式網頁照樣能用）。

-- 1. 起迄店號可以相同，但相同時一定是 30 分、來回 0 km
alter table public.t995_transfer_logs drop constraint if exists t995_transfer_logs_code_chk;
alter table public.t995_transfer_logs add constraint t995_transfer_logs_code_chk
  check (from_code ~ '^TW[A-Z][0-9]{3}$' and to_code ~ '^TW[A-Z][0-9]{3}$');
alter table public.t995_transfer_logs drop constraint if exists t995_transfer_logs_same_chk;
alter table public.t995_transfer_logs add constraint t995_transfer_logs_same_chk
  check (from_code <> to_code or (minutes = 30 and out_km = 0 and back_km = 0));

-- 2. 新增一筆（可帶申請餐廳；起迄相同時由資料庫強制 30 分、0 km、申請餐廳＝該店）
create or replace function public.t995_transfer_add2(p_password text, p_from_code text, p_from_name text, p_to_code text, p_to_name text,
                                                     p_out_km numeric, p_back_km numeric, p_minutes integer,
                                                     p_req_code text default null, p_req_name text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare new_id uuid; f text := upper(p_from_code); t text := upper(p_to_code);
        rc text := case when p_req_code is null then null else upper(p_req_code) end; rn text := p_req_name;
        o numeric := p_out_km; b numeric := p_back_km; m integer := p_minutes;
begin
  if not public.t995_transfer_pw_ok(p_password) then raise exception 'BAD_PASSWORD' using errcode = '28P01'; end if;
  if f = t then m := 30; o := 0; b := 0; rc := f; rn := p_from_name; end if;
  if rc is null then rn := null; end if;
  insert into public.t995_transfer_logs (from_code, from_name, to_code, to_name, out_km, back_km, minutes, req_code, req_name)
  values (f, p_from_name, t, p_to_name, o, b, m, rc, rn)
  returning id into new_id;
  return new_id;
end $$;

revoke all on function public.t995_transfer_add2(text,text,text,text,text,numeric,numeric,integer,text,text) from public;
grant execute on function public.t995_transfer_add2(text,text,text,text,text,numeric,numeric,integer,text,text) to anon, authenticated;
