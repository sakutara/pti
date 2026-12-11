## MODIFIED Requirements

### Requirement: Connect Gmail
The app SHALL let the user connect a Gmail account from the claim settings and from the send step, after showing an explanation that this permission only allows sending email the user confirms and does not read the mailbox, with a link to the privacy policy; once connected it SHALL show the connected email address.

#### Scenario: gmail-connection.connect.success
- **GIVEN** a configured client ID and an online device
- **WHEN** the user taps "Kết nối Gmail" and grants permission
- **THEN** the connected email address is shown and the send step offers sending by Gmail

#### Scenario: gmail-connection.connect.explanation
- **WHEN** the user taps "Kết nối Gmail" for the first time in a session
- **THEN** an explanation of the send-only permission and a link to `/privacy/` are shown before the Google consent window opens

#### Scenario: gmail-connection.connect.denied
- **WHEN** the user closes or denies the Google consent window
- **THEN** the app stays disconnected, shows that nothing was connected, and the send step still offers the mailto fallback

#### Scenario: gmail-connection.connect.offline
- **GIVEN** the device is offline
- **WHEN** the user taps "Kết nối Gmail"
- **THEN** the app says a network connection is needed to connect and does not open any window

#### Scenario: gmail-connection.connect.not-configured
- **GIVEN** `src/config.ts` has an empty Google client ID
- **WHEN** the claim settings and the send step render
- **THEN** no Gmail connect or Gmail send control is shown and only the mailto fallback is offered

### Requirement: Least privilege
For sending, the app SHALL request exactly the scopes `openid`, `email` and `https://www.googleapis.com/auth/gmail.send`. It SHALL request `https://www.googleapis.com/auth/gmail.readonly` only when the user turns on PTI email updates or runs a check, and SHALL NOT request any scope that composes, modifies or manages the mailbox.

#### Scenario: gmail-connection.scopes.exact
- **WHEN** the token request for sending is built
- **THEN** its scope string is exactly `openid email https://www.googleapis.com/auth/gmail.send`

#### Scenario: gmail-connection.scopes.read
- **WHEN** the token request for PTI email updates is built
- **THEN** its scope string is exactly `openid email https://www.googleapis.com/auth/gmail.readonly`
