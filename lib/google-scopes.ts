// Compartido por el inicio web, el nativo y la reconexión. Sin secretos.
export const googleScopes = {
  gmail: ['https://www.googleapis.com/auth/gmail.modify', 'https://www.googleapis.com/auth/gmail.send'],
  calendar: ['https://www.googleapis.com/auth/calendar'],
};

export const googleLoginOptions = {
  scopes: ['openid', 'email', 'profile', ...googleScopes.gmail, ...googleScopes.calendar].join(' '),
  queryParams: { access_type: 'offline', prompt: 'consent' },
};
