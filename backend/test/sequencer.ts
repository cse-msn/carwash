import { BaseSequencer } from 'vitest/node';
// Test files share one database; run them in a fixed order (reminders resets balances, so it goes last).
export default class NameSequencer extends BaseSequencer {
  async sort(files: Parameters<BaseSequencer['sort']>[0]) {
    return [...files].sort((a, b) => a.moduleId.localeCompare(b.moduleId));
  }
}
