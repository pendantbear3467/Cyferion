import { InfoPage } from './InfoPage'

export function PrivacyPolicy() {
  return (
    <InfoPage title="Privacy Policy" effectiveDate="November 14, 2026">
      <p>This page describes the information handled by the current Cyferion application. Hosting, payments, social sign-in, analytics integrations, and the Terra chatbot are not available in this release.</p>
      <h2>Accounts and contact forms</h2>
      <p>Creating an account stores your email address, display name, password hash, account creation time, and security information used to manage sign-in attempts and sessions. Saved account preferences and any subscription records are associated with your account.</p>
      <p>The contact form stores the name, email address, topic, and message you submit. Do not include passwords or sensitive personal information in a message.</p>
      <h2>Sessions and preferences</h2>
      <p>Essential session and security cookies support sign-in and protection against forged requests. Signing out ends your current session. Changing your password ends all existing sessions.</p>
      <p>Privacy and developer switches currently save preferences only. They do not control browser caching, disable essential cookies, or enable analytics. Use your browser controls to clear stored site data.</p>
      <h2>Community chat</h2>
      <p>Text messages are visible to other signed-in participants in the shared room. Chat does not provide end-to-end encryption or saved message history. Avoid sharing sensitive information.</p>
      <h2>Operational information</h2>
      <p>Servers and network providers may process connection details such as IP addresses, timestamps, and request metadata for service operation and security. The exact logs and retention depend on the deployment configuration.</p>
      <h2>Security and retention</h2>
      <p>Passwords are stored as hashes. Account and contact records remain stored until removed by an operator; automatic retention and self-service account deletion are not implemented. Contact the project to request access, correction, or deletion of your information.</p>
      <h2>Contact</h2>
      <p>For privacy questions or data requests, email <a href="mailto:pendantbear3467@gmail.com">pendantbear3467@gmail.com</a>. Third-party links have their own privacy practices.</p>
    </InfoPage>
  )
}
