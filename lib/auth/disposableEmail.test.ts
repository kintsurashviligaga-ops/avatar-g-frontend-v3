import { isDisposableEmail, refuseDisposableSignup } from './disposableEmail';

describe('isDisposableEmail', () => {
  it('matches listed domains and their subdomains, case-insensitively', () => {
    expect(isDisposableEmail('a@mailinator.com')).toBe(true);
    expect(isDisposableEmail('a@X.YOPMAIL.COM')).toBe(true);
    expect(isDisposableEmail('a@guerrillamail.com.')).toBe(true);
  });
  it('leaves real providers and look-alikes alone', () => {
    for (const e of ['a@gmail.com', 'a@yahoo.com', 'a@mail.ru', 'a@myavatar.ge', 'a@notmailinator.com', 'a@mailinator.com.ge', 'nonsense']) {
      expect(isDisposableEmail(e)).toBe(false);
    }
  });
});

describe('refuseDisposableSignup', () => {
  it('is off unless SIGNUP_BLOCK_DISPOSABLE is truthy', () => {
    expect(refuseDisposableSignup('a@mailinator.com', {} as NodeJS.ProcessEnv)).toBe(false);
    expect(refuseDisposableSignup('a@mailinator.com', { SIGNUP_BLOCK_DISPOSABLE: '0' } as unknown as NodeJS.ProcessEnv)).toBe(false);
    expect(refuseDisposableSignup('a@mailinator.com', { SIGNUP_BLOCK_DISPOSABLE: 'true' } as unknown as NodeJS.ProcessEnv)).toBe(true);
    expect(refuseDisposableSignup('a@gmail.com', { SIGNUP_BLOCK_DISPOSABLE: '1' } as unknown as NodeJS.ProcessEnv)).toBe(false);
  });
});
