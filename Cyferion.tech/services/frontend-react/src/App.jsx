import { Navigate, Route, Routes } from 'react-router-dom'
import './styles/site.css'
import './styles/account-settings.css'
import { Home } from './pages/Home.jsx'
import { Dashboards } from './pages/Dashboards.jsx'
import { Contact } from './pages/Contact.jsx'
import { ChatRoom } from './pages/ChatRoom.jsx'
import { Registration } from './pages/Registration.jsx'
import { PrivacyPolicy } from './pages/PrivacyPolicy.jsx'
import { TermsOfService } from './pages/TermsOfService.jsx'
import { ServerHosting } from './pages/ServerHosting.jsx'
import { AccountSettings } from './pages/AccountSettings.jsx'
import { ProtectedRoute } from './components/ProtectedRoute.jsx'

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<Home />} />
      <Route path="/server-hosting.html" element={<ServerHosting />} />
      <Route
        path="/dashboards.html"
        element={(
          <ProtectedRoute>
            <Dashboards />
          </ProtectedRoute>
        )}
      />
      <Route
        path="/account/settings"
        element={(
          <ProtectedRoute>
            <AccountSettings />
          </ProtectedRoute>
        )}
      />
      <Route path="/chat-room.html" element={<ProtectedRoute><ChatRoom /></ProtectedRoute>} />
      <Route path="/contact.html" element={<Contact />} />
      <Route path="/registration/registration.html" element={<Registration />} />
      <Route path="/information/PrivacyPolicy.html" element={<PrivacyPolicy />} />
      <Route path="/information/termsOfservice.html" element={<TermsOfService />} />

      <Route path="/server-hosting" element={<Navigate to="/server-hosting.html" replace />} />
      <Route path="/dashboards" element={<Navigate to="/dashboards.html" replace />} />
      <Route path="/chat-room" element={<Navigate to="/chat-room.html" replace />} />
      <Route path="/contact" element={<Navigate to="/contact.html" replace />} />
      <Route path="/registration" element={<Navigate to="/registration/registration.html" replace />} />

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}
