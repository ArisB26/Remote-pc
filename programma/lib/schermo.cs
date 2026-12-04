// Cattura dello schermo per Remote PC su Windows.
// Viene compilato sul PC alla prima apertura di «Schermo del PC», con il compilatore C# incluso in Windows
// (csc.exe di .NET Framework), e diventa lib\schermo.exe. Non usa la rete: legge comandi da stdin
// e risponde su stdout, una riga per comando.
//   L    → «L x,y,larghezza,altezza,principale;…» (un gruppo per monitor)
//   C n  → «J <JPEG in base64>» con l'immagine del monitor n, oppure «E» se non è possibile
using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Forms;

static class Schermo
{
    const int MaxWidth = 1920;
    const long Quality = 75;

    [DllImport("user32.dll")]
    static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")]
    static extern bool SetProcessDpiAwarenessContext(IntPtr value);
    [DllImport("shcore.dll")]
    static extern int SetProcessDpiAwareness(int value);

    // Ogni monitor con la sua risoluzione vera, anche quando hanno zoom diversi (es. portatile al 150%
    // e monitor esterno al 100%). Con la modalità più vecchia Windows rimpicciolisce e sfoca i monitor
    // con uno zoom diverso da quello principale.
    static void UseRealPixels()
    {
        try { if (SetProcessDpiAwarenessContext(new IntPtr(-4))) return; } catch (Exception) { }
        try { if (SetProcessDpiAwareness(2) == 0) return; } catch (Exception) { }
        try { SetProcessDPIAware(); } catch (Exception) { }
    }

    static ImageCodecInfo JpegCodec()
    {
        foreach (ImageCodecInfo codec in ImageCodecInfo.GetImageEncoders())
        {
            if (codec.MimeType == "image/jpeg") return codec;
        }
        throw new InvalidOperationException("Codifica JPEG non disponibile");
    }

    static string List()
    {
        StringBuilder text = new StringBuilder("L ");
        Screen[] screens = Screen.AllScreens;
        for (int i = 0; i < screens.Length; i++)
        {
            Rectangle b = screens[i].Bounds;
            if (i > 0) text.Append(';');
            text.Append(b.X).Append(',').Append(b.Y).Append(',').Append(b.Width).Append(',').Append(b.Height)
                .Append(',').Append(screens[i].Primary ? 1 : 0);
        }
        return text.ToString();
    }

    static string Capture(int index, ImageCodecInfo codec, EncoderParameters parameters)
    {
        Screen[] screens = Screen.AllScreens;
        if (index < 0 || index >= screens.Length) return "E";
        Rectangle b = screens[index].Bounds;
        using (Bitmap full = new Bitmap(b.Width, b.Height))
        {
            using (Graphics g = Graphics.FromImage(full))
            {
                g.CopyFromScreen(b.X, b.Y, 0, 0, b.Size);
            }
            int width = Math.Min(MaxWidth, b.Width);
            int height = (int)((long)b.Height * width / b.Width);
            using (Bitmap small = new Bitmap(width, height))
            using (MemoryStream stream = new MemoryStream())
            {
                using (Graphics g = Graphics.FromImage(small))
                {
                    g.InterpolationMode = InterpolationMode.HighQualityBilinear;
                    g.DrawImage(full, 0, 0, width, height);
                }
                small.Save(stream, codec, parameters);
                return "J " + Convert.ToBase64String(stream.ToArray());
            }
        }
    }

    static void Main()
    {
        // Pixel reali, gli stessi usati dal mouse, anche con lo zoom di Windows al 125% o 150%.
        UseRealPixels();
        ImageCodecInfo codec = JpegCodec();
        EncoderParameters parameters = new EncoderParameters(1);
        parameters.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, Quality);
        StreamWriter output = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false));
        output.AutoFlush = true;
        output.NewLine = "\n";

        string line;
        while ((line = Console.ReadLine()) != null)
        {
            string answer;
            try
            {
                int index;
                if (line == "L") answer = List();
                else if (line.StartsWith("C ") && int.TryParse(line.Substring(2), out index)) answer = Capture(index, codec, parameters);
                else answer = "E";
            }
            catch (Exception)
            {
                // Per esempio con il PC bloccato: Windows non permette di catturare lo schermo.
                answer = "E";
            }
            output.WriteLine(answer);
        }
    }
}
