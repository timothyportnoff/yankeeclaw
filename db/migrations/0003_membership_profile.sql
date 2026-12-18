-- Onboarding profile. avatar is public roster data; preferences are seat-private (you and your delegated agent).
alter table memberships add column avatar text check (avatar is null or avatar in ('pip','fenn','bud','echo','rivet','frost','mochi','dash','maple'));
alter table memberships add column preferences text check (preferences is null or char_length(preferences) <= 300);
alter table memberships add column controller_kind text not null default 'manual' check (controller_kind in ('manual', 'hosted', 'external'));
