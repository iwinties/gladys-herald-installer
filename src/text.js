// Gladys shows the language of the user from an `{ en, fr }` object. That works for
// the error of an action too, which it shows in red.

export class UserError extends Error {
  constructor(en, fr) {
    super(en);
    this.name = 'UserError';
    this.text = { en, fr };
  }
}

/** Run an action. The SDK sends the `message` of an error as it is. */
export async function answer(run) {
  try {
    return await run();
  } catch (error) {
    throw error.text ? Object.assign(new Error(), { message: error.text }) : error;
  }
}

/** One message for several TVs. It is an error when none of them is `ok`. */
export function together(messages) {
  const marked = (language) =>
    messages
      .map(({ ok, [language]: said }) =>
        messages.length > 1 ? `${ok ? '✅' : '❌'} ${said}` : said,
      )
      .join('\n');
  if (!messages.some(({ ok }) => ok)) throw new UserError(marked('en'), marked('fr'));
  return { en: marked('en'), fr: marked('fr') };
}
