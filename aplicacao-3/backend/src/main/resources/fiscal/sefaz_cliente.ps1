# Cliente SOAP da SEFAZ / Ambiente Nacional para o Lumeris Financeiro.
# Abre o certificado A1 (.pfx), assina (XMLDSig RSA-SHA1, padrão NF-e) os elementos pedidos e envia com o certificado (mTLS).
# Entrada por variáveis de ambiente (a senha nunca vai na linha de comando):
#   LUM_PFX, LUM_PFX_SENHA   certificado A1 e senha
#   LUM_DOC                  arquivo com o documento XML (ex.: envEvento, distDFeInt)
#   LUM_ASSINAR              nome da tag a assinar (ex.: infEvento); vazio = não assina
#   LUM_ENVELOPE             arquivo com o envelope SOAP contendo @@DOC@@
#   LUM_URL, LUM_ACTION      endereço do serviço e SOAPAction; LUM_URL vazio = só assina e devolve o documento
#   LUM_ALG                  "sha256" = assinatura RSA-SHA256 (NFS-e Nacional); vazio = RSA-SHA1 (NF-e)
#   LUM_SAIDA_DOC            se informado, grava ali o documento já assinado (para guardar o XML da nota)
#   LUM_MODO = "rest"        API REST com certificado: LUM_METODO (GET/POST) e LUM_CORPO (arquivo JSON) para LUM_URL
#                            LUM_FORM = "1": corpo é application/x-www-form-urlencoded (token OAuth do banco)
#                            LUM_CABECALHOS: arquivo JSON {nome: valor} (Authorization, x-conta-corrente…)
#   LUM_MODO = "pem2pfx"     junta LUM_CRT + LUM_KEY (formato PEM, como o Inter entrega) num .pfx em LUM_SAIDA_DOC,
#                            protegido por LUM_PFX_SENHA (18/11/2026)
#   LUM_MODO = "csr"         chave RSA nova em LUM_SAIDA_DOC + pedido de certificado (CSR) de LUM_ASSUNTO no stdout (Itaú, 7/12/2026)
# Saída (stdout, UTF-8): "HTTP <código>" na 1ª linha e o corpo da resposta (ou o documento assinado).
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Security
Add-Type -AssemblyName System.Net.Http

if ($env:LUM_MODO -eq 'pem2pfx') {
    $pem = [System.Security.Cryptography.X509Certificates.X509Certificate2]::CreateFromPemFile($env:LUM_CRT, $env:LUM_KEY)
    $bytes = $pem.Export([System.Security.Cryptography.X509Certificates.X509ContentType]::Pfx, $env:LUM_PFX_SENHA)
    [System.IO.File]::WriteAllBytes($env:LUM_SAIDA_DOC, $bytes)
    Write-Output 'HTTP 0'
    Write-Output ('{"titular":"' + $pem.GetNameInfo('SimpleName', $false).Replace('"', '') + '","valido_ate":"' + $pem.NotAfter.ToString('yyyy-MM-dd') + '"}')
    exit 0
}

if ($env:LUM_MODO -eq 'csr') {
    # certificado dinâmico do Itaú (7/12/2026): chave RSA 2048 nova + pedido de certificado (CSR) com o assunto LUM_ASSUNTO.
    # A chave vai para LUM_SAIDA_DOC (PEM); o CSR sai no stdout. A chave nunca sai deste computador.
    $rsa = [System.Security.Cryptography.RSA]::Create(2048)
    $req = [System.Security.Cryptography.X509Certificates.CertificateRequest]::new($env:LUM_ASSUNTO, $rsa,
        [System.Security.Cryptography.HashAlgorithmName]::SHA512, [System.Security.Cryptography.RSASignaturePadding]::Pkcs1)
    [System.IO.File]::WriteAllText($env:LUM_SAIDA_DOC, $rsa.ExportPkcs8PrivateKeyPem(), (New-Object System.Text.UTF8Encoding($false)))
    Write-Output 'HTTP 0'
    Write-Output $req.CreateSigningRequestPem()
    exit 0
}

$flags = [System.Security.Cryptography.X509Certificates.X509KeyStorageFlags]::UserKeySet
$cert = [System.Security.Cryptography.X509Certificates.X509Certificate2]::new($env:LUM_PFX, $env:LUM_PFX_SENHA, $flags)
if (-not $cert.HasPrivateKey) { throw 'Certificado sem chave privada.' }

function Novo-Cliente {
    $h = [System.Net.Http.HttpClientHandler]::new()
    [void]$h.ClientCertificates.Add($cert)
    # SEFAZ / NFS-e: TLS 1.2 fixo. Bancos (LUM_TLS=sistema): protocolo escolhido pelo Windows (TLS 1.3 quando houver) —
    # com TLS 1.2 forçado, o certificado do Inter convertido de PEM falha ("não há suporte para a função") — 18/11/2026
    if ($env:LUM_TLS -ne 'sistema') { $h.SslProtocols = [System.Security.Authentication.SslProtocols]::Tls12 }
    $c = [System.Net.Http.HttpClient]::new($h)
    $c.Timeout = [TimeSpan]::FromSeconds(90)
    return $c
}

if ($env:LUM_MODO -eq 'rest') {
    $cli = Novo-Cliente
    $req = [System.Net.Http.HttpRequestMessage]::new([System.Net.Http.HttpMethod]::new($env:LUM_METODO), $env:LUM_URL)
    if ($env:LUM_CABECALHOS) {
        $cab = [System.IO.File]::ReadAllText($env:LUM_CABECALHOS, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
        foreach ($p in $cab.PSObject.Properties) { [void]$req.Headers.TryAddWithoutValidation($p.Name, [string]$p.Value) }
    }
    if ($env:LUM_METODO -ne 'GET') {
        $txt = [System.IO.File]::ReadAllText($env:LUM_CORPO, [System.Text.Encoding]::UTF8)
        $tipo = if ($env:LUM_FORM -eq '1') { 'application/x-www-form-urlencoded' } else { 'application/json' }
        $req.Content = [System.Net.Http.StringContent]::new($txt, [System.Text.Encoding]::UTF8, $tipo)
        if ($env:LUM_FORM -eq '1') { $req.Content.Headers.ContentType = [System.Net.Http.Headers.MediaTypeHeaderValue]::new('application/x-www-form-urlencoded') }
    }
    $resp = $cli.SendAsync($req).GetAwaiter().GetResult()
    Write-Output ('HTTP ' + [int]$resp.StatusCode)
    Write-Output $resp.Content.ReadAsStringAsync().GetAwaiter().GetResult()
    exit 0
}

$doc = New-Object System.Xml.XmlDocument
$doc.PreserveWhitespace = $false
$doc.LoadXml([System.IO.File]::ReadAllText($env:LUM_DOC, [System.Text.Encoding]::UTF8))

if ($env:LUM_ASSINAR) {
    $alvos = @($doc.GetElementsByTagName($env:LUM_ASSINAR))
    foreach ($no in $alvos) {
        $id = $no.Attributes['Id'].Value
        $sx = New-Object System.Security.Cryptography.Xml.SignedXml($doc)
        $sx.SigningKey = [System.Security.Cryptography.X509Certificates.RSACertificateExtensions]::GetRSAPrivateKey($cert)
        $sx.SignedInfo.CanonicalizationMethod = 'http://www.w3.org/TR/2001/REC-xml-c14n-20010315'
        if ($env:LUM_ALG -eq 'sha256') {
            $sx.SignedInfo.SignatureMethod = 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256'
        } else {
            $sx.SignedInfo.SignatureMethod = 'http://www.w3.org/2000/09/xmldsig#rsa-sha1'
        }
        $ref = New-Object System.Security.Cryptography.Xml.Reference("#$id")
        if ($env:LUM_ALG -eq 'sha256') { $ref.DigestMethod = 'http://www.w3.org/2001/04/xmlenc#sha256' }
        else { $ref.DigestMethod = 'http://www.w3.org/2000/09/xmldsig#sha1' }
        $ref.AddTransform((New-Object System.Security.Cryptography.Xml.XmlDsigEnvelopedSignatureTransform))
        $ref.AddTransform((New-Object System.Security.Cryptography.Xml.XmlDsigC14NTransform))
        $sx.AddReference($ref)
        $ki = New-Object System.Security.Cryptography.Xml.KeyInfo
        $ki.AddClause((New-Object System.Security.Cryptography.Xml.KeyInfoX509Data($cert)))
        $sx.KeyInfo = $ki
        $sx.ComputeSignature()
        [void]$no.ParentNode.AppendChild($doc.ImportNode($sx.GetXml(), $true))
    }
}
$conteudo = $doc.DocumentElement.OuterXml
if ($env:LUM_SAIDA_DOC) { [System.IO.File]::WriteAllText($env:LUM_SAIDA_DOC, $conteudo, (New-Object System.Text.UTF8Encoding($false))) }

if (-not $env:LUM_URL) { Write-Output 'HTTP 0'; Write-Output $conteudo; exit 0 }

$envelope = [System.IO.File]::ReadAllText($env:LUM_ENVELOPE, [System.Text.Encoding]::UTF8).Replace('@@DOC@@', $conteudo)
$cli = Novo-Cliente
$corpo = [System.Net.Http.StringContent]::new($envelope, [System.Text.Encoding]::UTF8)
$corpo.Headers.ContentType = [System.Net.Http.Headers.MediaTypeHeaderValue]::Parse('application/soap+xml; charset=utf-8; action="' + $env:LUM_ACTION + '"')
$resp = $cli.PostAsync($env:LUM_URL, $corpo).GetAwaiter().GetResult()
Write-Output ('HTTP ' + [int]$resp.StatusCode)
Write-Output $resp.Content.ReadAsStringAsync().GetAwaiter().GetResult()
