-- 20261217000000 (the move to Cloud SQL) wrote the read policies again and lost two things that earlier migrations had put there:
-- 1. 20261039000000: membership is looked up ONCE per statement, not once per row. Measured at 800k appointments (4,000 per business): customers list 230-340 ms, 140-day report 350 ms.
-- 2. 20261054000000: messages meant for the platform's administrators are not shown to the business they are about.
-- Who may read what is otherwise unchanged: private.my_business_ids applies the same role and second-factor rules as private.is_member. Writes keep is_member (single rows).
grant execute on function private.my_business_ids(text) to tori_app;

alter policy appointments_select on public.appointments using (business_id in (select private.my_business_ids('staff')));
alter policy customers_select on public.customers using (business_id in (select private.my_business_ids('staff')));
alter policy notification_select on public.notification_log using (business_id in (select private.my_business_ids('staff')) and recipient <> 'admin');
alter policy waitlist_entries_select on public.waitlist_entries using (business_id in (select private.my_business_ids('staff')));
alter policy waitlist_offers_select on public.waitlist_offers using (business_id in (select private.my_business_ids('staff')));
alter policy appointment_payments_select on public.appointment_payments using (business_id in (select private.my_business_ids('staff')));
alter policy customer_packages_select on public.customer_packages using (business_id in (select private.my_business_ids('staff')));
alter policy audit_select_admin on public.audit_log using (business_id is not null and business_id in (select private.my_business_ids('admin')));
