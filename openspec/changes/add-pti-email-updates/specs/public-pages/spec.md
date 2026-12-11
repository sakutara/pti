## MODIFIED Requirements

### Requirement: About page
The site SHALL serve a static page at `/about/` that states in Vietnamese, with an English summary, what the app does, who it is for, that it is an independent personal non-profit project not affiliated with PTI or Marsh, that all personal data stays on the user's device, and how the optional Gmail permissions (sending, and reading PTI notices) are used, and that links to `/privacy/` and to the app.

#### Scenario: public-pages.about.content
- **WHEN** the built `/about/index.html` is read without running JavaScript
- **THEN** it contains the app name, a description of preparing and sending insurance claims, the statement that data stays on the device, and the non-affiliation statement

#### Scenario: public-pages.about.gmail-usage
- **WHEN** the page is read
- **THEN** it states that sending uses permission to send only emails the user composed and confirmed, and that reading is a separate opt-in used only for messages from `pticare@pti.com.vn`

#### Scenario: public-pages.about.links
- **WHEN** the page is read
- **THEN** it links to `/privacy/` and to the app at `/`, and the privacy link is visible without scrolling on a 360 px wide viewport

#### Scenario: public-pages.about.english-summary
- **WHEN** the page is read
- **THEN** it contains a section with `lang="en"` summarizing purpose, data handling and Gmail permission use

### Requirement: Privacy policy page
The site SHALL serve a static page at `/privacy/`, in Vietnamese and English, that states what data the app handles and where it is stored, that no personal data is sent to or stored on any server operated by the project, how Google user data is used, how to revoke access and delete data, a contact email, and the effective date.

#### Scenario: public-pages.privacy.no-server
- **WHEN** the page is read
- **THEN** it states that personal data is stored only in the browser on the user's device and that the project operates no server that receives it

#### Scenario: public-pages.privacy.google-data
- **WHEN** the page is read
- **THEN** it states that sending is used only for emails the user initiates, that reading is off by default, covers the whole mailbox technically but is used only for messages from `pticare@pti.com.vn`, which fields are stored, that message bodies are not stored, that the access token is kept only in memory, and that Google user data is not transferred, sold or used for advertising

#### Scenario: public-pages.privacy.limited-use
- **WHEN** the page is read
- **THEN** it contains the statement that the app's use and transfer of information received from Google APIs adheres to the Google API Services User Data Policy, including the Limited Use requirements

#### Scenario: public-pages.privacy.revoke-delete
- **WHEN** the page is read
- **THEN** it explains how to disconnect Gmail in the app, how to turn off PTI email updates, how to revoke access at `https://myaccount.google.com/permissions`, and how to delete all local data by clearing site data or the in-app reset

#### Scenario: public-pages.privacy.contact
- **WHEN** the built page is checked
- **THEN** it contains a real contact email address and no unreplaced placeholder such as `__CONTACT_EMAIL__`
