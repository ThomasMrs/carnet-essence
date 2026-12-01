begin;

alter table public.refuels
  add column date_precision text not null default 'day'
    check (date_precision = 'day' or (date_precision = 'month' and extract(day from filled_on) = 1)),
  add column note text check (char_length(note) <= 240),
  alter column is_full drop not null,
  drop constraint refuels_fuel_type_check,
  add constraint refuels_fuel_type_check
    check (fuel_type in ('sp95-e10', 'sp95', 'sp98', 'gazole', 'e85', 'gpl', 'other', 'unknown'));

commit;
