import { defineComponent, h, ref, watch } from 'vue';
import ExpenseSheet from '../../src/modules/expenses/ui/ExpenseSheet.vue';

// Recurring expenses no longer have a segment in "+". Exercise the sheet's
// own retry keys with a parent that closes it on done and can open it again.
export const RecurringExpense = defineComponent({
  props: { open: Boolean },
  setup(props) {
    const open = ref(props.open);
    watch(
      () => props.open,
      (value) => (open.value = value),
    );
    return () =>
      open.value ? h(ExpenseSheet, { open: true, onDone: () => (open.value = false) }) : null;
  },
});
