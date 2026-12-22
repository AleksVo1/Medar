-- Privacy-safe unique visitor counter (salted SHA-256 hash of IP per Kyiv day).
-- Raw IP addresses are never stored.

CREATE TABLE IF NOT EXISTS public.medar_site_visitors (
  day         date        NOT NULL,
  visitor_key text        NOT NULL CHECK (length(visitor_key) = 64),
  first_seen  timestamptz NOT NULL DEFAULT now(),
  last_seen   timestamptz NOT NULL DEFAULT now(),
  hits        integer     NOT NULL DEFAULT 1 CHECK (hits >= 1),
  PRIMARY KEY (day, visitor_key)
);

CREATE INDEX IF NOT EXISTS medar_site_visitors_day_idx
  ON public.medar_site_visitors (day DESC);

ALTER TABLE public.medar_site_visitors ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.medar_site_visitors FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.medar_record_visitor(p_day date, p_key text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_day IS NULL OR p_key IS NULL OR length(p_key) <> 64 THEN
    RAISE EXCEPTION 'invalid_visitor';
  END IF;

  INSERT INTO public.medar_site_visitors (day, visitor_key, first_seen, last_seen, hits)
  VALUES (p_day, p_key, now(), now(), 1)
  ON CONFLICT (day, visitor_key) DO UPDATE
    SET last_seen = now(),
        hits = public.medar_site_visitors.hits + 1;
END;
$$;

CREATE OR REPLACE FUNCTION public.medar_visitor_stats(p_days integer DEFAULT 7, p_today date DEFAULT (timezone('Europe/Kyiv', now()))::date)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_days integer := CASE WHEN p_days IN (1, 7, 30) THEN p_days ELSE 7 END;
  v_start date := p_today - (v_days - 1);
  v_today integer;
  v_week integer;
  v_month integer;
  v_total integer;
  v_series jsonb;
BEGIN
  SELECT COUNT(*) INTO v_today FROM public.medar_site_visitors WHERE day = p_today;
  SELECT COUNT(DISTINCT visitor_key) INTO v_week FROM public.medar_site_visitors WHERE day >= p_today - 6 AND day <= p_today;
  SELECT COUNT(DISTINCT visitor_key) INTO v_month FROM public.medar_site_visitors WHERE day >= p_today - 29 AND day <= p_today;
  SELECT COUNT(DISTINCT visitor_key) INTO v_total FROM public.medar_site_visitors;

  SELECT COALESCE(jsonb_agg(jsonb_build_object('day', d::text, 'count', COALESCE(c.cnt, 0)) ORDER BY d), '[]'::jsonb)
    INTO v_series
  FROM generate_series(v_start, p_today, interval '1 day') AS g(d)
  LEFT JOIN (
    SELECT day, COUNT(*)::integer AS cnt
    FROM public.medar_site_visitors
    WHERE day >= v_start AND day <= p_today
    GROUP BY day
  ) c ON c.day = g.d::date;

  RETURN jsonb_build_object(
    'days', v_days,
    'today', COALESCE(v_today, 0),
    'week', COALESCE(v_week, 0),
    'month', COALESCE(v_month, 0),
    'total', COALESCE(v_total, 0),
    'series', v_series
  );
END;
$$;

REVOKE ALL ON FUNCTION public.medar_record_visitor(date, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.medar_visitor_stats(integer, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.medar_record_visitor(date, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.medar_visitor_stats(integer, date) TO service_role;
