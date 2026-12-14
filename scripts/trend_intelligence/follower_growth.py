    rows.sort(key=lambda x: (
        float(x.get("momentum_priority_score") or 0),
        1 if str(x.get("views_velocity_kind") or "") == "observed" else 0,
        float(x.get("views_velocity_per_hour") or 0),
        -(_age_hours(x) if _age_hours(x) is not None else 999999.0),
        float(x.get("follow_growth_score") or 0),
        observed_at(x),
    ), reverse=True)