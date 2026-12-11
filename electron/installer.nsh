; Página personalizada del instalador NSIS para capturar opcionalmente la GEMINI_API_KEY
!include nsDialogs.nsh

Var DialogApiKey
Var LabelApiKey
Var TextApiKey
Var GeminiApiKeyValue

Page custom ApiKeyPageCreate ApiKeyPageLeave

Function ApiKeyPageCreate
  nsDialogs::Create 1018
  Pop $DialogApiKey
  ${If} $DialogApiKey == error
    Abort
  ${EndIf}

  ${NSD_CreateLabel} 0 0 100% 30u "Ingresa tu API Key de Google Gemini (opcional). Si la dejas vacía, la aplicación te la solicitará al abrirse."
  Pop $LabelApiKey

  ${NSD_CreateText} 0 36u 100% 14u "$GeminiApiKeyValue"
  Pop $TextApiKey

  nsDialogs::Show
FunctionEnd

Function ApiKeyPageLeave
  ${NSD_GetText} $TextApiKey $GeminiApiKeyValue
FunctionEnd

!macro customInstall
  ${If} $GeminiApiKeyValue != ""
    FileOpen $0 "$INSTDIR\gemini.key" w
    FileWrite $0 "$GeminiApiKeyValue"
    FileClose $0
  ${EndIf}
!macroend
