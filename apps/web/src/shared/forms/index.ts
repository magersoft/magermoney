/**
 * How an entity is written down: the screen, the check its button makes, and
 * which record it is open on. The fields themselves are `@magermoney/ui`'s
 * (docs/design/direction.md, «Поля и формы»).
 */
export { default as EntityForm } from './EntityForm.vue';
export { default as FormSection } from './FormSection.vue';
export { default as SavedBefore } from './SavedBefore.vue';
export { default as ChangedElsewhere } from './ChangedElsewhere.vue';
export { default as ChangedRows } from './ChangedRows.vue';
export type { Changed, Say } from './changed-fields';
export { default as LeaveGuard } from './LeaveGuard.vue';
export { provideAfterSave } from './after-save';
export { useDraft } from './use-draft';
export { periodRefused } from './period-refused';
export { useFormCheck, type Problem } from './use-form-check';
export { useEdited } from './use-edited';
export { useDeletionEnd } from './use-deletion-end';
export { default as DeleteQuestion } from './DeleteQuestion.vue';
export { useDeleteQuestion } from './use-delete-question';
export { useWriteHold } from './use-write-hold';
export { useOneWrite, type OneWrite } from './use-one-write';
export { useRecorded, useRecordedInPlace, type Recorded } from './use-recorded';
export { default as RecordedLine } from './RecordedLine.vue';
