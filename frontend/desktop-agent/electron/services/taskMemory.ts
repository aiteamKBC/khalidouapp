// Spec 023: the task this person is working on, while the tracker stays open. In memory only.
//
// It decides which task a session should name and nothing else: it never starts, ends or times one.
//   - A new session on the same day takes back the task chosen in this run.
//   - After a restart of the app nothing stays selected: a session that outlived the last run
//     gives up its task once, and the task is offered instead.
//   - "No task", another sign-in and a new local day forget the choice.

/** The work offered with one click. Here and not in agentApi, because the window reads this type too. */
export type LastTask = { id: string; title: string; house: { en: string; ar: string } | null };

export type TaskMoment = {
  /** One sign-in of one person; null while signed out. */
  owner: string | null;
  /** The employee's local work date. */
  day: string;
  /** The session that is counting now; null when nothing may be switched. */
  session: { taskId: string | null; startedBeforeLaunch: boolean } | null;
  /** The work this person can select now. */
  openTaskIds: string[];
};

export class TaskMemory {
  private owner: string | null = null;
  private day = "";
  /** undefined: nothing chosen yet. null: "No task" was chosen. */
  private choice: string | null | undefined;
  private justLaunched = true;

  private enter(owner: string | null, day: string) {
    if (owner !== this.owner) {
      // Signing out or in is not a restart of the app.
      if (this.owner !== null) this.justLaunched = false;
      this.choice = undefined;
    } else if (day !== this.day) {
      this.choice = undefined;
    }
    this.owner = owner;
    this.day = day;
  }

  /** The person chose this, here or in the portal. */
  chosen(owner: string | null, day: string, taskId: string | null) {
    this.enter(owner, day);
    if (owner === null) return;
    this.choice = taskId;
    this.justLaunched = false;
  }

  /** The switch the running session needs, or null when it is right as it is. */
  next(moment: TaskMoment): { taskId: string | null } | null {
    this.enter(moment.owner, moment.day);
    const { session } = moment;
    if (moment.owner === null || !session) return null;
    if (this.justLaunched) {
      if (session.taskId !== null && session.startedBeforeLaunch) return { taskId: null };
      this.justLaunched = false;
    }
    // Only a session with no task is given one, so a newer choice is never replaced.
    if (this.choice && session.taskId === null && moment.openTaskIds.includes(this.choice))
      return { taskId: this.choice };
    return null;
  }

  /** Whether to offer the last task: only until something is chosen today. */
  offersLastTask(owner: string | null, day: string): boolean {
    this.enter(owner, day);
    return owner !== null && this.choice === undefined;
  }
}
