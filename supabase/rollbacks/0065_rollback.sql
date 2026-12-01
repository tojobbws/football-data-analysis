-- Rolls back 0065. Rows already pruned are gone; this only makes both tables insert-only again.
drop function if exists fp_prune_model_history(bigint[]);

drop trigger if exists probability_predictions_immutable on probability_predictions;
create trigger probability_predictions_immutable before update or delete on probability_predictions
  for each row execute function fp_reject_change();

drop trigger if exists analysis_candidates_immutable on analysis_candidates;
create trigger analysis_candidates_immutable before update or delete on analysis_candidates
  for each row execute function fp_reject_change();

drop function if exists fp_reject_change_unless_pruning();
