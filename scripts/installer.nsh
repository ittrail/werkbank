; Nur beim Deinstallieren: Den Magic Link trägt Werkbank selbst ein (setAsDefaultProtocolClient), hier kommt er wieder weg.
; Bei einem Update läuft das alte Deinstallationsprogramm auch, dann bleibt der Eintrag.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    DeleteRegKey HKCU "Software\Classes\werkbank"
  ${endIf}
!macroend
